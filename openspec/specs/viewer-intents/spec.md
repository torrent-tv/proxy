# viewer-intents Specification

## Purpose

What a viewer wants and where they are reaches the proxy as facts of `viewer.sync`, which the page alone writes. Forms, order of steps and
names: `openspec/changes/archive/2026-12-29-viewer-intents/design.md`.

## Requirements

### Requirement: The first event of a connection names its viewer

The `source` of the first valid event on a peer connection, `/viewers/<id>`, SHALL name the viewer present on it. The proxy SHALL accept
no message `{ "type": "viewer" }`. When the last connection that carries a viewer closes, the viewer SHALL be let go of as before.

#### Scenario: A report of the link names the viewer (AC 3.2)
- **WHEN** the first event of a new connection is a `link.report` of `/viewers/a`
- **THEN** viewer `a` is present

#### Scenario: One of two connections closes (AC 3.2)
- **GIVEN** viewer `a` on a media and a control connection
- **WHEN** the control connection closes
- **THEN** the viewer stays, with their outputs, their replica and the proxy's store for them

### Requirement: The proxy keeps one replica and one store for each viewer

For each viewer the proxy SHALL keep one replica of their newest `viewer.sync` store and one `viewing.sync` store whose fact `viewing` is that
store's id. A `viewer.sync` store with another id SHALL get a new `viewing.sync` store. Both SHALL end when the viewer is let go of. Every event of one
channel SHALL reach all stores with the same connection object, only after `read` returned it, and the first SHALL attach that connection.

#### Scenario: The first event of a connection is a store's (AC 3.2)
- **WHEN** the first event on a new connection is a `viewer.sync` message with a file and a seek
- **THEN** it is read, the synchronization completes, and the seek is answered on that connection

#### Scenario: Another file (AC 3.2)
- **WHEN** the page starts a second `viewer.sync` store
- **THEN** the proxy writes a new `viewing.sync` store that names it, and no `seekAnswer` of the first is in it

#### Scenario: The viewer leaves and returns (AC 3.2)
- **GIVEN** a viewer whose seek was adopted and whose last connection closed
- **WHEN** the page connects again with the same store and the same seek
- **THEN** that seek is adopted once more, the viewer is placed by the last report, and `seekAnswer` has the seek's id

#### Scenario: One viewer's messages change nothing of another's (AC 3.2)
- **GIVEN** two viewers of one output
- **WHEN** one of them seeks, reports, chooses a subtitle and cancels a request
- **THEN** place, phase, choice, entries of `Assignments`, replica and store of the other are as they were

#### Scenario: A second connection of a viewer in a file (AC 4.1)
- **WHEN** it is made
- **THEN** it is attached to the file's stores before the `viewing.sync` store that names them

### Requirement: The last seek is adopted once and answered

When a replica brings a `seek` whose id is not the last one acted on, together with `file`, the proxy SHALL adopt it at once, whether the viewer has
outputs or none, and SHALL then write `seekAnswer` with that id and `adopted: true`. The file's source need not be registered. An
exception SHALL give `adopted: false` with the reason `failed`, and that id SHALL not be tried again. Ids SHALL be compared
for equality only. Each adoption SHALL write one line `[viewing] seek adopted id= position= from= viewer= outputs= ms=`, and
each failure one `[viewing] seek failed id= reason= viewer= error=`.

#### Scenario: The file was just opened (AC 3.2)
- **GIVEN** a viewer without an output
- **WHEN** the first `viewer.sync` brings a file and a seek
- **THEN** the viewer has that file and that place, and `seekAnswer` has the seek's id with `adopted: true`

#### Scenario: A session is being allocated (AC 3.2)
- **GIVEN** a session start whose allocation has not ended
- **WHEN** a seek to 900 s arrives
- **THEN** it is answered at once, and the allocated output is claimed for the viewer at 900 s

#### Scenario: Playing (AC 3.2)
- **GIVEN** a viewer on a picture, a step and a soundtrack
- **WHEN** a seek arrives
- **THEN** they are moved once, the plan runs, and `seekAnswer` has the id

#### Scenario: The output was lost (AC 3.2)
- **GIVEN** a viewer whose session has ended
- **WHEN** a seek arrives
- **THEN** it is adopted and answered as without an output

#### Scenario: Made while the page was disconnected (AC 3.2)
- **GIVEN** three seeks written while no connection was open
- **WHEN** the page connects
- **THEN** one adoption follows, of the last one

#### Scenario: A new process (AC 3.2)
- **GIVEN** a proxy process that never held the viewer
- **WHEN** the page connects with a seek to 600 s and a report at 2 700 s that names it
- **THEN** the viewer is placed at 2 700 s, and the line says `from=report`

#### Scenario: The source is registered after the adoption (AC 3.2)
- **GIVEN** a new process, a viewer placed in file 2 of a source it does not have, and another viewer on a registered source
- **WHEN** the preparation runs, and the page then registers the source
- **THEN** the other viewer's files are prepared all the time, and file 2 is prepared after the registration

#### Scenario: The adoption throws (AC 3.2)
- **WHEN** placing the viewer throws
- **THEN** `seekAnswer` is `{ id, adopted: false, reason: "failed" }`, one `seek failed` line is written, the process goes on, and the next
  seek is adopted

#### Scenario: The effect of another fact throws (AC 3.2)
- **WHEN** a change brings a seek, a picture, a report of that seek and a subtitle choice, and the effect of one of the last three throws
- **THEN** the other two have their effects, `seekAnswer` has the id with `adopted: true`, one line `[viewing] fact failed fact= viewer= error=` names the fact, and that
  fact is not acted on again until it changes; the picture is, with the next report that is acted on

#### Scenario: Two seeks in a row (AC 3.2)
- **WHEN** a second seek arrives after the first was answered
- **THEN** `seekAnswer` has the second id

### Requirement: Seek and report place the viewer together

The proxy SHALL read `seek` and `report` of one change together and place the viewer so:

| The change brings | The viewer stands at |
|---|---|
| a seek, and a report that names it | the report's position |
| a seek, and a report that names another one | the seek's position; position and buffer of the report are not used |
| a seek and no report | the seek's position |
| a report that names the adopted seek | the report's position |
| a report that names another than the adopted one | where they stood |

#### Scenario: A seek during playback (AC 3.2)
- **GIVEN** a viewer at 100 s whose last report names the first seek
- **WHEN** a second seek to 900 s arrives, the report still naming the first
- **THEN** they stand at 900 s, and nothing is taken from the report's buffer

#### Scenario: A report of the adopted seek (AC 3.2)
- **WHEN** a report that names the adopted seek says 905 s
- **THEN** the viewer stands at 905 s

#### Scenario: A report of a refused seek (AC 3.2)
- **GIVEN** a seek that was answered `adopted: false`
- **WHEN** a report names it
- **THEN** the viewer stands where they stood

### Requirement: A session start places the viewer where their record says

`POST /api/transcode-sessions` SHALL carry no position and no number of a viewing. The proxy SHALL place the viewer where their record says when it takes the output
for them. Nothing the request says SHALL change the viewer's report or link reading; the output SHALL be judged by the viewer's last link sample. A start for a viewer who has no adopted seek in that file SHALL be answered 409 with a problem without a name and with `canRetry: false`, before an output is
opened. `POST /api/playback-plan` SHALL change neither file, place nor phase of a viewer. A start that puts the viewer on the
output SHALL log `viewer <id> placed on <output id> at <s>s`.

#### Scenario: A start after a seek (AC 3.2)
- **GIVEN** a viewer whose adopted seek is at 300 s
- **WHEN** a session is started
- **THEN** the output is opened for 300 s, the viewer stands there, and the line says so

#### Scenario: A start after the report of a new process (AC 3.2)
- **GIVEN** a new process whose first change brought a seek and a report of it with 12.5 s buffered
- **WHEN** a session is started
- **THEN** the viewer still has 12.5 s buffered, with the capture of that report

#### Scenario: A start without a seek (AC 3.2)
- **WHEN** a session is started for a viewer who has no adopted seek
- **THEN** the answer is 409 and no output is opened

### Requirement: An entry of `Assignments` lives with its requests

An entry SHALL hold the output that answered an address and the ids of the requests it answered. Adopting a seek SHALL remove every entry
of the viewer, and SHALL keep the output chosen for each height and the hold of every response being sent. Both SHALL end as before, at the latest when the viewer is let go of. An `http.cancel` SHALL remove its request from the entry, also when the answer has been sent completely, and the
entry with its last request. A request that is no longer open SHALL make no entry. An entry SHALL keep at most 64 ids, as many as a report may list open requests (`contract/asyncapi.json`, `requestDemand.open`). With one more
it SHALL keep none and stand until the next adopted seek, as the entry of a request without an id does, and the log SHALL say so once for each entry: `[assignment] stands until the next seek viewer=<id> address=<address> requests=64`, the texts escaped.

#### Scenario: A late request of the left viewing (AC 3.2)
- **GIVEN** a seek to 900 s adopted, and a request for the old place that arrives after it and is answered
- **WHEN** its cancellation arrives after the whole answer was sent
- **THEN** no entry of it is left, and the next segment prepared is the one after the new position

#### Scenario: A seek keeps the chosen output (AC 3.2)
- **GIVEN** a viewer with output `a` chosen for 720 and a segment of output `b` being sent
- **WHEN** a seek is adopted
- **THEN** no address is given any more, `a` and `b` are both still held, `b` until its response ends, and the next request for 720 goes to `a`

#### Scenario: Cancelled while its output is being resolved (AC 3.2)
- **WHEN** the cancellation arrives before the output is known
- **THEN** no entry is made

#### Scenario: A body refused for want of memory (AC 3.2)
- **GIVEN** a request of a data channel whose body the proxy has no room for
- **WHEN** it is refused, once with the body whole and once while it is arriving
- **THEN** it is no longer open, and no entry is made for it

#### Scenario: Two requests for one address (AC 3.2)
- **GIVEN** an address answered twice
- **WHEN** one of the two is cancelled
- **THEN** the entry stays, and a third request is answered by the same output

#### Scenario: One address asked for without end (AC 3.2)
- **GIVEN** an address answered 64 times without a cancellation
- **WHEN** it is answered again, and then each of the 65 requests is cancelled
- **THEN** one line says that the entry stands until the next seek, the entry stays after the cancellations with no id kept, and the next adopted seek removes it

### Requirement: A held request of a left viewing ends by its cancellation

A seek SHALL NOT wake, refuse or end a held request. A held request SHALL end by its file, by an answer of its output, or when its requester is gone.
No request SHALL be refused for the seek it was made under. A request for a segment that is in nobody's zone of the map SHALL be answered 409 `request-obsolete`, as before.

#### Scenario: A seek with a request held (AC 3.2)
- **GIVEN** a request held for a segment at 100 s
- **WHEN** a seek to 900 s is adopted, and then the request is cancelled
- **THEN** it is held until the cancellation and ends with it, and nothing is answered

#### Scenario: Another viewer waits for the same segment (AC 3.2)
- **GIVEN** two viewers held for one segment
- **WHEN** one of them seeks and cancels
- **THEN** the other's request is still held, and gets the file

### Requirement: The report is read from the viewer's store

A report SHALL be acted on when it names the adopted seek, once when it changes, or when that seek is adopted if it came before. It SHALL do what the route `net-report` did when it names a session, and what `sources/viewer` did
when it names none. A later report SHALL replace the earlier one whole. The routes `net-report`, `sources/viewer`, `seek` and POST `subtitles`
SHALL NOT exist.

#### Scenario: A report with a session (AC 3.2)
- **WHEN** a report names a session, a place and `playing`
- **THEN** the viewer's place, phase, buffer and demand are those of the report, and the plan runs under the same conditions as before

#### Scenario: A report without a session (AC 3.2)
- **WHEN** a file is played without an output and a report arrives
- **THEN** the viewer's place and phase in the source are those of the report

#### Scenario: Pause before the first report (AC 3.2)
- **WHEN** a file is opened with `paused: true` and no report
- **THEN** the viewer counts as paused, not as waiting

### Requirement: Picture and subtitle choice are read from the viewer's store

`picture` SHALL set the step on screen, the way it was chosen and the visible size: when it changes, and again with every report that is acted on, before that report is read. So
a step stated before the viewer has an output, or before that step is opened, SHALL be the step on screen from the first report after both are there. A session start SHALL use the visible size
of its request for the opening, and SHALL write it into the viewer's record only when the record has none. `subtitles` SHALL
set or clear the chosen subtitle. A choice that names a track which the file's track table, once read, does not have or has as no text, or a file that is not
beside the video, SHALL be kept as stated and count as refused: playback SHALL NOT wait for it. `subtitles` of a progress answer SHALL name a chosen track of the played file, with `ready: true` when it is refused, and SHALL be null for a
subtitle file and for a track of another file.

#### Scenario: The step is stated before its output exists (AC 3.2)
- **GIVEN** a new process, whose first change brings file, seek, report and `picture` with the height 540
- **WHEN** the output and its step 540 are opened for the viewer, and then a report comes with the same `picture`
- **THEN** the step on screen is 540, the base picture no longer counts as watched, and the report is judged on the step

#### Scenario: The visible size changes during a session start (AC 3.2)
- **GIVEN** a session start that says 960 by 540, and a `picture` of 1920 by 1080 that comes while it allocates
- **WHEN** the start ends
- **THEN** the viewer's visible size is 1920 by 1080

#### Scenario: A choice before the source is registered (AC 3.2)
- **GIVEN** a new process whose first change brings a seek and the choice of track 3
- **WHEN** a progress answer is made before the track table is read, and one after it
- **THEN** the first names track 3 with `ready: false`, the second names track 3 with what is known of it

#### Scenario: A track that is no text (AC 3.2)
- **WHEN** the chosen track turns out to be a picture track
- **THEN** the progress answer names it with `ready: true`, and playback does not wait for it

#### Scenario: A subtitle file (AC 3.2)
- **WHEN** the choice is a subtitle file, beside the video or not, and the track table is read
- **THEN** the progress answer has `subtitles: null`, and playback does not wait for it

#### Scenario: Subtitles off (AC 3.2)
- **WHEN** `subtitles` becomes `{ off: true }`
- **THEN** the next answer has `subtitles: null`

### Requirement: Each link sample arrives once

The proxy SHALL take the viewer's link readings only from `link.sample`: no request and no report states one. Every valid one SHALL replace the viewer's reading, also when it says the same. A progress request SHALL add the reading the viewer
then has to the trend, each reading at most once. A sample SHALL NOT make a viewer present, and SHALL plan nothing by itself.

#### Scenario: A sample before a session (AC 3.2)
- **WHEN** a `link.sample` of a viewer without an output arrives
- **THEN** the session they start next is judged by it

#### Scenario: The files of a source are read (AC 3.2)
- **GIVEN** a viewer whose last sample has a median of 18.5 Mbit/s
- **WHEN** GET `files` or `stats` comes, with or without `linkMbps` in its query
- **THEN** the snapshot of the file has 18.5 Mbit/s and the age of that sample

### Requirement: A progress answer names the seek it was calculated for

A progress request SHALL carry no number of a viewing. Its answer SHALL have `seekId`: the id of the adopted seek of the viewer when the request came, or null. A seek
adopted during the calculation SHALL change neither that id nor the status.

#### Scenario: A seek during the calculation (AC 3.2)
- **GIVEN** a progress request under seek `a` whose forecast is running
- **WHEN** seek `b` is adopted
- **THEN** the answer is 200 with `seekId` `a`, and the next request is calculated for `b`

### Requirement: Snapshots taken before a seek belong to the file

A `files` or `stats` answer for a viewer who has no adopted seek SHALL keep its snapshot by viewer, source and file. The first adoption for that
file SHALL take it into the wait `<source>:<file>:<seek id>`; snapshots of other files SHALL be dropped.

#### Scenario: Files read, then a file chosen (AC 3.2)
- **GIVEN** a viewer who read the files of a source
- **WHEN** their first seek in file 2 is adopted
- **THEN** the wait of that seek has the snapshot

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

### Requirement: The quality advice is a fact of the proxy's store

After each judgement of a viewer's report the proxy SHALL write `advice` into their `viewing.sync` store when it differs from the value there. Its values SHALL be those of
the progress answer for the output the page addressed: `sessionId`, `requestedHeight` (0 when nothing is asked for), `requestedUrgent`, `minimumBufferSeconds` and the word of `servingVerdict`. A value the
proxy does not have SHALL be left out, and a new store SHALL begin without `advice`.

#### Scenario: The proxy asks for a lower height (AC 4.1)
- **GIVEN** a viewer in automatic quality with a stated report
- **WHEN** its judgement sets a standing ask of 720, and the next report is judged with the same ask
- **THEN** `advice` with `requestedHeight` 720 is written once
- **WHEN** the ask is dropped
- **THEN** `advice` has `requestedHeight` 0

#### Scenario: The advice changes while the page is away (AC 4.1)
- **GIVEN** a viewer kept by one connection, and a second one that has closed
- **WHEN** `advice` changes and the second connection is made again
- **THEN** the replica on it has the present `advice`

#### Scenario: A restarted proxy whose clock is behind (AC 4.1)
- **WHEN** a new process whose clock is 10 minutes behind judges a report of the page that comes back
- **THEN** the page's replica has the `advice` of the new process, and none of the one before

### Requirement: The live sessions of a viewer are a fact of the proxy's store

`sessions` SHALL be the ids of the live outputs this viewer's starts were answered with, or their report names, whosever picture they are a step of. The proxy SHALL write it when it changes, and into every new store before a connection is attached. An id SHALL be there before
the start that gives it is answered, and SHALL leave only when the output ends, the page releases that session, or a start ends without an answer and the page does not have the id (no start was answered with it and no report named it).

#### Scenario: The start is answered (AC 4.1)
- **WHEN** a start makes an output, or joins one that is there
- **THEN** the id is in `sessions` before the answer is sent

#### Scenario: A start ends without an answer (AC 4.1)
- **WHEN** a start is aborted or fails after it has claimed its output
- **THEN** the id is not in `sessions`, unless a start was answered with it or a report named it

#### Scenario: An encoder fails with viewers present (AC 4.1)
- **GIVEN** two viewers on one output and a third on another
- **WHEN** the proxy disposes the first output
- **THEN** its id leaves `sessions` of the two, and the third viewer's store does not change

#### Scenario: A step of the picture
- **WHEN** the viewer moves to another step or soundtrack of the same picture
- **THEN** `sessions` does not change

#### Scenario: The start is answered with a step of another viewer's picture (AC 4.1)
- **GIVEN** a viewer with a picture and a step of it
- **WHEN** the start of a second viewer is answered with that step, and the second viewer then moves to another step
- **THEN** its id is in the second viewer's `sessions` before the answer and after the move
- **WHEN** the proxy disposes that output
- **THEN** the id leaves
