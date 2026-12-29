# request-body-room Specification

## Purpose

Whether the memory free at that moment holds a request body and the files a torrent lists, what is promised to requests in progress, and what is answered and logged when there is no room.

## Requirements

### Requirement: A body is taken when free memory holds it

The proxy SHALL take a request body longer than one data-channel message (`MAX_DC_MESSAGE_BYTES`) only when its
need, read from the measured points, is at most the memory free at that moment less what the requests in progress were
promised. The points are read between two by a straight line, below the first and above the last by the ratio of that
point. No fixed size SHALL refuse a body that the runtime can hold as one string.

#### Scenario: Two amounts of free memory
- **WHEN** a body of 1 MiB is stated with 143 MiB free, and again with 142 MiB free
- **THEN** the first may arrive and the second is refused

#### Scenario: Two bodies at the same time
- **WHEN** two bodies arrive that fit alone and not together
- **THEN** the first that is whole is taken, the other is refused, and is taken once the request of the first has ended

#### Scenario: A large body on a machine with room
- **WHEN** a body of 33 MiB is stated with 64 GiB free
- **THEN** it is taken

### Requirement: An ordinary request does not depend on free memory

A body no longer than one data-channel message SHALL be taken whatever the free memory and the promises are.
The files of a torrent in it are judged by their own requirement. An event of the viewer's store (`viewer.sync`) SHALL ask
for no room.

#### Scenario: A seek while memory is short (AC 3.2)
- **WHEN** `viewer.sync` brings a seek or a viewer's report while the free memory reads 0 or another body was promised all of it
- **THEN** it reaches the store of that viewer, and the seek is adopted

#### Scenario: A small body while memory is short
- **WHEN** a request with a body of one message or less arrives while the free memory reads 0 or another body was promised all of it
- **THEN** it reaches the local server

### Requirement: Every end of a request gives its memory back

What a body was promised SHALL be given back once, when its request is answered, fails, is cancelled, or loses its
channel or connection, also when the connection is found to be gone without a close event of its channel. A body that
ends before it is whole, by a cancel, another length than stated or the time, SHALL have no promise.

#### Scenario: Each end
- **WHEN** a request that was promised all the free memory ends in one of these ways
- **THEN** the next body of the same length is taken

#### Scenario: A connection without a close event
- **WHEN** the transport no longer knows a connection while an answer waits for its channel, and no close event comes
- **THEN** the requests of all its channels end and their memory is given back

### Requirement: The files a torrent lists are asked for before it is parsed

When a `.torrent` is registered, the proxy SHALL count the files its `info` lists, without building them and without
reading the content of a string, and SHALL take it only when free memory holds their measured need. A torrent whose
body and files together need no more than a body of one data-channel message, and one that lists no files, SHALL
always be taken. A torrent with a key `__proto__` SHALL be refused as one that cannot be parsed. A refusal for memory SHALL be
`409` with `outcome: "no-capacity"`, `reason: "memory"`, `figures: null`, and SHALL register nothing. The promise SHALL
end with the registration.

#### Scenario: Many files
- **WHEN** a torrent that lists 10786 files in a body of 713856 bytes is registered with 465 MiB free, and again with
  466 MiB free
- **THEN** the first is answered `409` and is not registered, and the second is registered

#### Scenario: A name that looks like files
- **WHEN** a file's name or the piece hashes hold the bytes of further entries
- **THEN** they are not counted

#### Scenario: A film without a list of files
- **WHEN** a torrent that lists no files, in a body longer than one message, is registered while no memory is free or
  all of it is promised
- **THEN** it is registered, and no `[body]` line is written for its files

#### Scenario: Files the count does not see
- **WHEN** a torrent has its files or its `info` under the key `__proto__`
- **THEN** it is answered as one that cannot be parsed, and is not registered

#### Scenario: A torrent of few files, or a magnet link
- **WHEN** a torrent of 300 files in a small body, or a magnet link, is registered with no memory free
- **THEN** it is registered

### Requirement: A direct request follows the same rule

A request that the data channel did not forward SHALL be judged by the same promises and at the same moments. With no
room it SHALL be answered `409` with `outcome: "no-capacity"`, `reason: "memory"` and `figures: null`; with a body of
no stated length, `411`. A body that is not complete within `PARTIAL_REQUEST_TTL_MS` SHALL end with its connection.

#### Scenario: No room
- **WHEN** a direct request states a body that free memory does not hold
- **THEN** it is answered `409` before its body is read, and no route runs

#### Scenario: No room any more
- **WHEN** the free memory falls below the need while a direct body arrives, or when it is whole
- **THEN** it is answered `409`, the body is not joined and no route runs

#### Scenario: An answer before the body is read
- **WHEN** a direct request is answered before its body was read, and its connection is kept
- **THEN** the next request on that connection is answered, and nothing is promised to the first

#### Scenario: An answer before the body is read, and the rest is not sent
- **WHEN** a direct request is answered before its body was read, and the rest of the body is not sent
- **THEN** its connection ends when `PARTIAL_REQUEST_TTL_MS` has passed

#### Scenario: No stated length
- **WHEN** a direct request sends its body in chunks without a length
- **THEN** it is answered `411` and no route runs

### Requirement: The log says why a body was taken or refused

For each judged body the proxy SHALL write one `[body]` line, when it is refused or when it is whole, with the stated
size, the need, the free memory, what is promised to how many others and the verdict, a refusal as a warning. A refusal
while the body arrives SHALL name how much of it is here. At the end of a taken one a line SHALL name the free memory
then and now.

#### Scenario: A refusal
- **WHEN** a body of 925204 bytes is refused with 120 MiB free
- **THEN** one warning names 904 KiB stated, 134 MiB needed and 120 MiB free

### Requirement: Memory is promised to a body that is whole

The proxy SHALL ask for room when the length of a body longer than one data-channel message is stated, before it keeps any byte, again each time a further
`MAX_DC_MESSAGE_BYTES` of it have arrived, and when it is whole, before it is joined. Only when it is whole SHALL its
need be promised.

#### Scenario: A body that is only stated
- **WHEN** a body is stated that needs all the free memory, and none or a part of it has arrived
- **THEN** nothing is promised to it, and another body of the same length that is whole is taken

#### Scenario: Memory falls while a body arrives
- **WHEN** the free memory falls below the need of a body that is arriving
- **THEN** it is refused at the next question, what arrived of it is let go, and it is not forwarded

#### Scenario: A sender that leaves before its body is whole
- **WHEN** the connection of a direct body ends before the body is whole
- **THEN** what arrived of it is let go at once

#### Scenario: An answer before the body was read
- **WHEN** a direct request is answered before its body was read, and its sender sends the rest, leaves, or stops
- **THEN** nothing of the body stays in memory after the answer, and a body that stops still ends with its connection when its time has passed
