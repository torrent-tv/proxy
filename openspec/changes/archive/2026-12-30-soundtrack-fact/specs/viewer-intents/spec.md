## ADDED Requirements

### Requirement: The soundtrack a viewer listens to is read from their store

`soundtrack` of `viewer.sync` SHALL be read when it changes and when a seek is adopted in another file: after the seek's adoption, before `picture` and `report`, and before `seekAnswer` is
written. What the proxy sends a viewer SHALL stay its own record, which the page's fact does not replace. While there is no record, the proxy SHALL make it once from the fact, by the rule
that decides every soundtrack's mode, before it resolves any file of a soundtrack for that viewer and before it weighs the load of their link. While the file's soundtracks are not known it SHALL make none. A viewer with a record SHALL keep it when the fact changes; the first segment of another
track and a session start change it. Another file SHALL clear both. A viewer without a record and without the fact SHALL get the output's own soundtrack.

When the output has no such track or cannot serve it to that browser, the fact SHALL have no effect: the seek stays adopted, the output's own soundtrack is used, and one line says the reason. For an output with its sound muxed in the fact SHALL have no effect and write no line: what
the picture carries is what the viewer is sent. A record made
from the fact SHALL write one line `[viewing] soundtrack track= sent= from=wish viewer=`. An effect that throws SHALL be handled as that of any other fact, with `fact=soundtrack`.

#### Scenario: A new process (AC 3.6)
- **GIVEN** a process that never held the viewer, and a file whose track 1 has a stated rate
- **WHEN** the first change brings file, seek, report and `soundtrack` `{ trackIndex: 1, browserPlays: false }`, a session is started, and the first request is a segment of track 1
- **THEN** the segment comes from the output of track 1 in AAC, and so does every later one

#### Scenario: The session stayed and the viewer had gone (AC 3.6)
- **GIVEN** a viewer sent track 1 in AAC, whose last connection closed while the output stayed
- **WHEN** they connect again with the same store and ask for a segment of track 1, with no session start and no `/warm`
- **THEN** it comes from the output of track 1 in AAC, and one line says `sent=aac from=wish`

#### Scenario: A track without a stated rate (AC 3.6)
- **WHEN** the fact says `browserPlays: true` for a track that nothing states a rate for
- **THEN** it is sent as AAC, and the record says so

#### Scenario: A second connection beside the first (AC 3.6)
- **GIVEN** a known viewer with a record
- **WHEN** a second connection brings the same store
- **THEN** the record and the output of their next segment are those from before

#### Scenario: The output has no such track (AC 3.6)
- **WHEN** the fact names track 7 of a file with two tracks
- **THEN** `seekAnswer` has `adopted: true`, the output's own soundtrack is used, and one line names the reason

#### Scenario: The link is weighed before any sound is asked for (AC 3.6)
- **GIVEN** a viewer the proxy does not know, whose fact names track 1 with `browserPlays: false`, on an output that stayed, and a link that carries a higher step with the output's own soundtrack but not with track 1 in AAC
- **WHEN** their reports are judged before their first request for a file of a soundtrack
- **THEN** the load counts track 1 in AAC, that step is not asked for, and the record says track 1 in AAC

### Requirement: A preparation waits for the viewer's present place

A request that prepares a soundtrack or a step (`.../warm?position=`) SHALL place the viewer where it says, and SHALL be answered `204` when the segment of the prepared output at the viewer's place at that time can be served. When a report or a seek has
moved them since, it SHALL wait for the segment of the new place and no longer for that of the old one. It SHALL look again at each segment of that output that is published and at each report of that viewer that is acted on. It
SHALL have no deadline. No held request of the player SHALL change its segment by this. It SHALL always end: by `204`, by `500` when the production failed, by `404` when the prepared output is gone, and without an answer when the page cancels it or the
connection it came over closes. While the viewer is not on the prepared output it SHALL keep the segment it waited for last.

#### Scenario: The picture plays on while a step is prepared (AC 3.6)
- **GIVEN** a request that prepares the step 540 at 100 s, whose segment at 100 s is never made
- **WHEN** a report says 120 s, and the segment of the step at 120 s is published
- **THEN** the request is answered `204`

#### Scenario: A seek while a soundtrack is prepared (AC 3.6)
- **GIVEN** a request that prepares track 1 at 100 s, whose segment there is never made, and an existing segment of track 1 at 900 s
- **WHEN** the viewer seeks to 900 s and a report names that seek
- **THEN** the request is answered `204` without another publication

#### Scenario: The viewer or the prepared output goes (AC 3.6)
- **GIVEN** a held request that prepares a step
- **WHEN** the viewer's last connection closes, and, in a second run, the prepared output is disposed of
- **THEN** in the first run the wait ends and holds nothing more; in the second the request is answered `404`
