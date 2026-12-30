## MODIFIED Requirements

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
