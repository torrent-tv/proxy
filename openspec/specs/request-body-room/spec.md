# request-body-room Specification

## Purpose

Whether the memory free at that moment holds a request body and the files a torrent lists, what is promised to requests in progress, and what is answered and logged when there is no room.

## Requirements

### Requirement: A body is taken when free memory holds it

The proxy SHALL take a request body longer than one data-channel message (`MAX_DC_MESSAGE_BYTES`) only when its
need is at most the memory free at that moment less what the requests in
progress were promised. The need SHALL be read from the measured points: between two by a straight line, below the
first and above the last by the ratio of that point. It SHALL decide before it keeps any byte of the body. No fixed size SHALL refuse a body that the
runtime can hold as one string.

#### Scenario: Two amounts of free memory
- **WHEN** a body of 1 MiB is stated with 143 MiB free, and again with 142 MiB free
- **THEN** the first is taken and the second is refused

#### Scenario: Two bodies at the same time
- **WHEN** two bodies are stated that fit alone and not together
- **THEN** the second is refused, and is taken once the request of the first has ended

#### Scenario: A large body on a machine with room
- **WHEN** a body of 33 MiB is stated with 64 GiB free
- **THEN** it is taken

### Requirement: An ordinary request does not depend on free memory

A body no longer than one data-channel message SHALL be taken whatever the free memory and the promises are.
The files of a torrent in it are judged by their own requirement.

#### Scenario: A seek while memory is short
- **WHEN** a seek or a viewer report arrives while the free memory reads 0 or another body was promised all of it
- **THEN** it reaches the local server

### Requirement: Every end of a request gives its memory back

What a body was promised SHALL be given back once, when its request is answered, fails, is cancelled, has a body of
another length than stated, does not arrive in time, or loses its channel or connection.

#### Scenario: Each end
- **WHEN** a request that was promised all the free memory ends in one of these ways
- **THEN** the next body of the same length is taken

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

A request that the data channel did not forward SHALL be judged by the same promises. With no room it SHALL be
answered `409` with `outcome: "no-capacity"`, `reason: "memory"` and `figures: null`; with a body of no stated length,
`411`. A body that is not complete within `PARTIAL_REQUEST_TTL_MS` SHALL end with its connection.

#### Scenario: No room
- **WHEN** a direct request states a body that free memory does not hold
- **THEN** it is answered `409` before its body is read, and no route runs

#### Scenario: No stated length
- **WHEN** a direct request sends its body in chunks without a length
- **THEN** it is answered `411` and no route runs

### Requirement: The log says why a body was taken or refused

For each judged body the proxy SHALL write one `[body]` line with the stated size, the need, the free memory, what is
promised to how many others and the verdict, a refusal as a warning; and at the end of a taken one, a line with the
free memory then and now.

#### Scenario: A refusal
- **WHEN** a body of 925204 bytes is refused with 120 MiB free
- **THEN** one warning names 904 KiB stated, 134 MiB needed and 120 MiB free
