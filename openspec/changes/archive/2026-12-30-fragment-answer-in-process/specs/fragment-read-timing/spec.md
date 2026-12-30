## MODIFIED Requirements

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
