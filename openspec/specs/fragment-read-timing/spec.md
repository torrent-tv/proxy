# fragment-read-timing Specification

## Purpose

The proxy log says where the time of a local read goes: in a sent answer's line and in a line for each fragment read whole, without changing any answer.

## Requirements

### Requirement: A sent answer's line says where its read time went

The `[net-debug] sent` line SHALL state, for `readMs`: the reads, those during which the loop turned, the turns, the
main thread's processor and run queue times, the loop's idle time, and the rest of `readMs`. It SHALL state the turns
waiting for the channel's queue and the bytes the local connection had carried before the answer, `n/a` after an
in-process call of the web server. Earlier fields SHALL keep their names, meaning and order.

#### Scenario: The parts add up
- **GIVEN** fake sources that advance by known amounts during each read
- **WHEN** an answer of several chunks is sent
- **THEN** each part is the sum of its advances over the reads only, and the four times add up to `readMs`

#### Scenario: Work outside the reads is not counted
- **GIVEN** fake sources that also advance while a chunk is handed to the channel and while its queue drains
- **WHEN** the answer is sent
- **THEN** no part of the read contains those advances, and `drainTurns` has the turns of the queue waits

#### Scenario: The host does not count the wait for a processor
- **WHEN** the scheduler's file is missing, unreadable, malformed or reads `0 0 0`
- **THEN** the line has `runqMs=n/a`, the other parts are stated, the answer is sent whole and the file is not tried again

#### Scenario: A new and a used connection
- **WHEN** two answers are sent one after the other over one local connection
- **THEN** the first line has `connBytes=0` and the second the bytes the connection had carried before it

#### Scenario: A call that fails leaves nothing behind
- **WHEN** a forwarded call is refused, aborted or fails before its headers
- **THEN** nothing of it stays in the table of calls in flight, and a later call with another id is reported its own bytes

#### Scenario: A made fragment
- **WHEN** a made fragment is answered by an in-process call
- **THEN** its line has `connBytes=n/a` and `turns=0`

### Requirement: A fragment read whole says what its file operations waited for

For each media fragment that is read whole before it is answered, the proxy SHALL write one `[fragment-file]` line with
the output, the file name, the length of the answer, and the time and parts of the check that the file is there and of
its read.

#### Scenario: A made fragment is answered
- **WHEN** a made fragment is served
- **THEN** one `[fragment-file]` line is written before the answer's body is read, with `bytes` equal to the length of the body

#### Scenario: No fragment is answered
- **WHEN** the request is for a playlist or an init, or the fragment is not made, not closed or short of a track
- **THEN** no `[fragment-file]` line is written

### Requirement: Measuring changes no answer

The measurement SHALL not change the bytes, headers or order of an answer, start no timer, and throw nothing into the
send.

#### Scenario: A source fails
- **WHEN** reading the scheduler's file throws during a send
- **THEN** the answer arrives whole and is reported complete
