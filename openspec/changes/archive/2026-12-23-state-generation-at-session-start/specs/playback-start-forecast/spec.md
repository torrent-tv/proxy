# playback-start-forecast — delta spec (proxy)

## ADDED Requirements

### Requirement: A session start states the viewer's generation

`POST /api/transcode-sessions` SHALL carry `generation`, the page's current generation of the viewing. A start whose
`generation` is missing, or is not a JSON number that is a safe integer of 0 or more (a negative number, a fraction or a
string), SHALL be answered 400 with `generation must be a whole number of 0 or more.` before any output is opened,
and SHALL place no viewer.
When the start admits the viewer to an output, whether it puts the viewer on it or finds the viewer already on it, the
proxy SHALL take the stated generation as the viewer's own (`Assignments.joinedIn`): monotonic, as a seek's is, so a
stated generation below the one held leaves the held one; the generation left is marked with the moment it stopped
being current, so its acceptance window applies to it. A start SHALL NOT record a seek answer. On a start that puts the
viewer on the output or raises its generation, the proxy SHALL log
`viewer <consumer> placed on <output id> in generation <stated> (held <held before the start>)`; a start that does
neither SHALL log no such line.

#### Scenario: A viewer the proxy does not hold starts in a raised generation (AC-27)
- **GIVEN** a proxy that does not hold the viewer, and a page whose generation is 3
- **WHEN** the page starts a session with `generation: 3`
- **THEN** the viewer is held in generation 3
- **AND** a following progress request with `generation=3` is not answered 409

#### Scenario: A start without a valid generation is refused (AC-28)
- **GIVEN** a start whose `generation` is missing, -1, 1.5 or the string `"3"`
- **WHEN** the route reads it
- **THEN** it answers 400 with `generation must be a whole number of 0 or more.`, opens no output and holds no viewer

#### Scenario: A start does not take the viewer back (AC-29)
- **GIVEN** a viewer held in generation 5 by a seek
- **WHEN** a start states generation 3
- **THEN** the viewer stays in generation 5, and the seek's answer stays as it was

#### Scenario: A start says where the viewer was placed (AC-31)
- **GIVEN** a viewer the proxy holds in generation 1, not on the picture
- **WHEN** a start with `generation: 4` places it on the picture
- **THEN** the log has the line `viewer <consumer> placed on <picture id> in generation 4 (held 1)`

#### Scenario: A start for a viewer already on the output raises its generation (AC-27, AC-31)
- **GIVEN** a viewer a start put on the picture in generation 1
- **WHEN** a start with `generation: 4` and then one with `generation: 2` find it on the picture
- **THEN** the viewer is held in generation 4 after both, and the log has `placed on <picture id> in generation 4 (held 1)`
  for the first and no placement line for the second

### Requirement: A superseded progress request is logged once per pair

When a progress request is answered as superseded (its stated generation is not the one the proxy holds for its
consumer), the proxy SHALL log
`progress refused <output id> consumer=<consumer>: superseded, stated generation=<stated> held=<held|none>`, `none` when
the proxy holds no generation for that consumer. The line SHALL be written once for each change of the pair (stated,
held) of a consumer, not once per request. What is remembered of the pairs said SHALL be bounded: a held viewer's last
pair is kept on its viewer record and goes with it; for consumers the proxy does not hold, each output keeps at most the
last (consumer, pair), so a stream of distinct consumer ids grows no memory.

#### Scenario: Three requests with the same pair log one line, a changed pair logs again (AC-30)
- **GIVEN** a viewer held in generation 0
- **WHEN** three progress requests state generation 2, two state generation 3, and after a seek to generation 1 one
  more states generation 3
- **THEN** each is answered 409, and the log has exactly three refusal lines: `stated generation=2 held=0`,
  `stated generation=3 held=0` and `stated generation=3 held=1`

#### Scenario: A consumer the proxy does not hold (AC-30)
- **GIVEN** a consumer the proxy does not hold
- **WHEN** three progress requests state generation 2
- **THEN** each is answered 409 and the log has one line ending `stated generation=2 held=none`

#### Scenario: Unheld consumers are remembered one at a time per output (AC-30)
- **GIVEN** a held viewer and an output
- **WHEN** a consumer the proxy does not hold is refused, then other unheld consumers, then the first one again with the
  same pair; and the held viewer is refused before and after them with the same pair
- **THEN** the first unheld consumer's line is written again, and the held viewer's line is written once; a viewer that
  has gone and comes back is a new record, and its line is written again

#### Scenario: A request in the held generation logs no refusal
- **GIVEN** a viewer held in generation 0
- **WHEN** a progress request states generation 0
- **THEN** it is answered 200 and no refusal line is written

## MODIFIED Requirements

### Requirement: The proxy keeps the time it answered each viewer's latest seek

The proxy SHALL keep, for each viewer, the time of the latest `/seek` that stated an integer generation, as
`{ generation, at }`, replace it at each such seek whose generation is not below the viewer's current one, leave it as it
is at a seek of an older generation (a seek that arrives after a later one), and read it only when its generation is the
viewer's current one. A session start that states a generation SHALL NOT make or replace that record: it answers no
seek.
`ViewerRequests` SHALL give the forecast `seekAnsweredAgeMs`, the age of that time at the forecast, and null when no
record of the current generation exists.

#### Scenario: The proxy records its answer by generation (AC-32)
- **GIVEN** a viewer, and `requestSeek` called with generation 4 and later with generation 5
- **WHEN** the record of the seek answer is read for generation 4 and for generation 5
- **THEN** generation 4 has no record and generation 5 has the time of its own call
- **AND GIVEN** a seek that states no integer generation, no record is made

#### Scenario: The forecast of a seeking viewer (AC-32)
- **GIVEN** `ViewerRequests` with a fake clock, a viewer whose `requestSeek` for generation 3 ran at time T, and the
  viewer's report of generation 3 with a `STOPPED` stream marked `seek-restatement`, forecast at T + 0.2 s
- **WHEN** the forecast runs
- **THEN** the answer does not have reason `request-release-unavailable`, and the `playback readiness` line's stream fact
  carries `stoppedFor`
- **AND GIVEN** the same report one seek later (generation 4 answered, the report still of generation 3), the report
  does not count, as before

#### Scenario: A start answers no seek (AC-29)
- **GIVEN** a viewer that no seek has stated a generation for
- **WHEN** a start places it in generation 3, and a later start in generation 4
- **THEN** the record of the seek answer has nothing for generation 3 or for generation 4
