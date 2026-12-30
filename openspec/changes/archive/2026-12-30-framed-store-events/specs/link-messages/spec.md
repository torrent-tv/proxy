## ADDED Requirements

### Requirement: The events of a file's stores go one after another

The proxy SHALL send the `material.sync` events of one data channel in the order they were made, each only after the one before is sent whole. Before each message of them, a whole event or a frame, it SHALL wait until the channel's queue is empty or the channel ends. No message of another type SHALL wait for them.

#### Scenario: Two long events (AC 4.1)
- **WHEN** two stores answer with 531 313 bytes each
- **THEN** every frame of the first is sent before the first frame of the second

#### Scenario: A seek is answered meanwhile (AC 4.1)
- **WHEN** `seekAnswer` is written while the frames of an event are being sent
- **THEN** it is sent before the last of them

#### Scenario: The connection is lost between two frames (AC 4.1)
- **WHEN** the channel closes after the first frame
- **THEN** nothing more is sent on it, the queue is given up, and the line ends with `ended=closed`

#### Scenario: A seek is answered among many events below the bound (AC 4.1)
- **GIVEN** thirty stores whose first answers have just under 262 144 bytes each
- **WHEN** `seekAnswer` is written after the first of them is handed over
- **THEN** it is handed over before the second

### Requirement: The events of a store that is left are not sent

When a connection is detached from a store, the proxy SHALL drop the events of that store that wait in the connection's queue. One whose first frame is sent SHALL be sent to its last frame.

#### Scenario: Another file is opened while events wait (AC 4.1)
- **GIVEN** an event of the first file of which one frame is sent, and two more events of that file in the queue
- **WHEN** the connection is detached from the stores of that file and attached to those of another
- **THEN** the begun event is sent to its last frame, the two are not sent, and the events of the other file follow

### Requirement: A question of a page waits for its turn

A question of a page to a file's store SHALL wait in the connection's queue and SHALL be answered when its turn comes, from the store as it is then. A question for the hashes of a store is the first of a page's replica: the questions of that store that still wait on the connection SHALL be dropped for it, without a line in the log, and an answer that has begun SHALL be sent to its end. No other question SHALL take the place of another. For one connection and one store two questions SHALL wait at the most, as many as a page's synchronizer has open at once; one above that SHALL be dropped, with a line in the log.

#### Scenario: A question is repeated (AC 4.1)
- **GIVEN** a connection whose queue is not empty
- **WHEN** fifty questions for the tables of one store arrive
- **THEN** two of them are answered, with what the store holds when each answer is made, and the others are dropped

#### Scenario: A page opens a store again (AC 4.1)
- **GIVEN** two questions of a store that wait on a connection
- **WHEN** the page, which has closed its replica of the store and opened another, asks for the hashes
- **THEN** the two are dropped, and every question of the new replica is answered

#### Scenario: A page that asks once (AC 4.1)
- **WHEN** a page asks for the hashes and, before that answer, for the tables
- **THEN** both are answered

### Requirement: A long event goes in frames

A `material.sync` event above 262 144 bytes SHALL go as binary frames of at most 65 536 bytes of it (chosen), under the event's id, with bit 1 set in each and bit 0 in the last. The end SHALL be logged as `[sync] framed type= bytes= frames= ms= queued=`.

#### Scenario: Exactly the bound and one byte more (AC 4.1)
- **WHEN** an event has 262 144 bytes, and another 262 145
- **THEN** the first is one text message and the second is frames whose bytes, joined, are its text
