## MODIFIED Requirements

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

## ADDED Requirements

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
