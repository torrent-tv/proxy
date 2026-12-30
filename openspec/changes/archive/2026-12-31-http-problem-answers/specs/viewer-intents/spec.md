## MODIFIED Requirements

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
