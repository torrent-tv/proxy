# thread-messages Specification

## Purpose

The messages between the main thread and the torrent thread of the proxy (`services/torrent/worker/`). The kinds and what each carries are in
`contract/asyncapi.json`, channel `torrentThread`.

## Requirements

### Requirement: Every message between the proxy's threads is an event of the contract

The main thread and the torrent thread SHALL send each other only events of the channel `torrentThread`, as objects, with the sources `/threads/main` and `/threads/torrent`. The kinds of the channel, those
that `services/torrent/worker/protocol.js` names and those that are sent SHALL be the same. An answer, a part of a read, a cancellation and an acknowledgement SHALL name in `causationid` the `id` of the question or the read.

#### Scenario: Each question (AC 7)
- **WHEN** the main thread asks each question it has
- **THEN** each message is read as an event, and no two have the same `id`

#### Scenario: Answers in another order (AC 2.1)
- **WHEN** two questions are answered, the second one first
- **THEN** each gets its own answer

### Requirement: A refused message ends the wait for it and changes nothing else

A message that is not an event of the contract from the other thread SHALL be dropped with one line `[contract] dropped type= reason= path= from=main-thread|torrent-thread`, at most 20 for each side. The torrent
thread SHALL run nothing for it, and SHALL answer it with `thread.error` when its `id` is a UUID, unless it is `fragment-done` or `sync`. On the main thread the question or the read that its `causationid` names SHALL end
with an error; for a read the main thread SHALL also send `fragment-done` and `cancel-read`.

#### Scenario: A question with a wrong field (AC 2.2)
- **WHEN** the main thread asks for bytes from 1.5
- **THEN** nothing is read, one line names `/data/start`, and the caller gets an error with that path

#### Scenario: A question that nobody can be told of (AC 2.2)
- **WHEN** a message has no `id`, or one that is no UUID
- **THEN** one line is written and nothing is sent

#### Scenario: A wrong acknowledgement (AC 2.2)
- **WHEN** `fragment-done` comes in a wrong form
- **THEN** one line is written, nothing is sent and no piece is let go

#### Scenario: A wrong answer (AC 2.2)
- **WHEN** an answer has not the form that its question gets, comes from another sender or has an unknown type
- **THEN** that question ends with an error after one line, and every other question still waits for its own answer

#### Scenario: A wrong part of a read (AC 2.2)
- **WHEN** a fragment has a wrong field, or its place is not inside its shared memory
- **THEN** the read ends with an error and not as a whole body, the piece is let go and the reading is cancelled

#### Scenario: An answer that cannot be sent (AC 2.2)
- **WHEN** the result of a question cannot be cloned
- **THEN** the caller gets an error

### Requirement: Bytes between the threads are not copied

The memory of the bytes of `read-held` and `read-held-ranges` SHALL be transferred when the answer owns all of it, and SHALL stay with its owner otherwise. A fragment SHALL be a position in shared memory, and its piece
SHALL stay in place until the main thread sends `fragment-done`.

#### Scenario: Memory that the answer owns (AC 2.1)
- **WHEN** the bytes of an answer cover their whole buffer
- **THEN** the buffer is empty on the torrent thread after the answer

#### Scenario: Memory that others read (AC 2.1)
- **WHEN** the bytes are a part of a larger buffer
- **THEN** the buffer is whole on the torrent thread after the answer

#### Scenario: A fragment (AC 2.1)
- **WHEN** the shared memory of a fragment changes after the fragment was sent
- **THEN** the main thread sees the change, and it sends `fragment-done` only when the reader lets the fragment go

### Requirement: No answer overtakes a fact

The torrent thread SHALL write what has changed of its facts before it sends an answer, `file-complete` or `holdings-changed`.

#### Scenario: After an allowance (AC 7)
- **WHEN** the main thread gives the torrent thread a share of the disk or of memory and the answer has come
- **THEN** the number it reads is the one after that share

#### Scenario: A complete file (AC 7)
- **WHEN** the main thread is told that a file is complete
- **THEN** the file is on its list

### Requirement: A wrong message of the store is answered to nobody

A `thread.sync` message that is not of the contract SHALL be dropped with one line, and no `thread.error` SHALL be sent for it.

#### Scenario: Without a store (AC 2.2)
- **WHEN** a `thread.sync` message has no `subject`
- **THEN** one line is written, nothing is sent and the facts stay
