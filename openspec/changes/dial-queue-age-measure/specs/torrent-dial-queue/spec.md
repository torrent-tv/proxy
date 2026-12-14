## ADDED Requirements

### Requirement: Every address pushed to the dial queue is stamped
`measureDialQueue(torrent, { log, now, collect, heapUsed })` SHALL, once per torrent, wrap `torrent._queue.push` so that each pushed
peer gets the clock reading `now()` at the push and an origin: `s` when the push happens inside a call of
`torrent.addPeer` (a source reported the address), otherwise `r` (WebTorrent re-added it after a close). It SHALL also
wrap `torrent.addPeer` so that, for a string address, the time of the report is kept per address, whether or not the
address is accepted. Calling `measureDialQueue` again on the same torrent SHALL change nothing. The wrappers SHALL
call the original and return its result unchanged; the order of the queue SHALL be unchanged. `collect` and `heapUsed` are kept
for `reportDialQueue`, which hands them to `measureQueuedEntryHeap`: `collect` left `undefined` means the default collector of
design D6 and `heapUsed` left `undefined` means `v8.getHeapStatistics().used_heap_size`; `collect: null` means no collection
function can be obtained, and the `not measured` line is written.

#### Scenario: A source reports an address
- **WHEN** `addPeer("1.2.3.4:5000", "tracker")` is called and the address is queued
- **THEN** the queued peer is stamped with origin `s` and the address has a report time

#### Scenario: WebTorrent re-adds an address
- **WHEN** the queue gets a peer pushed outside any `addPeer` call
- **THEN** it is stamped with origin `r` and the address's report time is not changed

#### Scenario: Installed twice
- **WHEN** `measureDialQueue` is called twice on one torrent
- **THEN** one push is stamped once and one `addPeer` call is recorded once

### Requirement: A dial is recorded when the drain takes an entry
The wrapper of `_drain` installed by `measureDialQueue` SHALL treat a call as a dial taken exactly when the entry that
was at the head of the queue before the call, and was not `destroyed` before it, has a `conn` after it. A drain held back
at the connection limit, a drain that returns early, an empty queue and a head that was destroyed SHALL record nothing.
A dial taken SHALL record: the queue age (the clock at the take minus the push stamp, absent without a stamp), the number
of earlier dials of the same address, the time since a source last reported the address (absent when none did), the origin,
the transport (`U` for `utpOutgoing`, `T` for `tcpOutgoing`) and the time of the take.

#### Scenario: A held-back drain
- **WHEN** the connection limit holds the drain back
- **THEN** no dial is recorded and the head of the queue keeps its stamp

#### Scenario: A repeat dial
- **WHEN** the same address is dialled for the second time
- **THEN** the second record has one earlier dial

#### Scenario: Queue age
- **WHEN** an entry pushed at clock 1000 is taken at clock 94412 through a free slot
- **THEN** its queue age is 93412 ms

### Requirement: A dial's outcome is recorded once
For each dial taken, the measurement SHALL record exactly one outcome and the time from the take to it: `c` connected when
the peer emits `connect`; `o` connect timeout when the peer is destroyed before any connect with an error whose message is
`connect timeout`; `e` error when it is destroyed before any connect with any other error (the error's `code`, else its
message, is kept); `d` dropped when it is destroyed before any connect with no error. A destroy after a connect SHALL change
nothing. The record SHALL be made before the original `destroy` runs.

#### Scenario: Connected, then closed
- **WHEN** a dialled peer emits `connect` and is destroyed later with an error
- **THEN** the outcome is `c` and nothing else is recorded for that dial

#### Scenario: Connect timeout
- **WHEN** a dialled peer is destroyed with `new Error("connect timeout")` before any connect
- **THEN** the outcome is `o`

#### Scenario: Socket error
- **WHEN** a dialled peer is destroyed with an error that has `code` `ECONNREFUSED` before any connect
- **THEN** the outcome is `e` with the code `ECONNREFUSED`

#### Scenario: Removed while dialling
- **WHEN** a dialled peer is destroyed with no argument before any connect
- **THEN** the outcome is `d`

### Requirement: One window line per memory-line write
`reportDialQueue(torrent)` SHALL, when dials have settled since its previous call, write one line
`dial-queue: [<infohash8>] window <S>s: <N> dial(s) settled (connected <C>, connect timeout <O>, error <E>, dropped <D>), <R> repeat; queue <Q>`
then, when <E> is above 0, `; error codes <CODE> <n>, ...` (codes in order of first seen), then, while a resume burst is open,
`; resume +<T>s`, then `; dials ` and one token per settled dial in the order they settled, separated by one space. `S` and `T` are
seconds with one decimal; `<R>` counts settled dials with at least one earlier dial of the address; `<Q>` is the queue length when
the line is written. A token is `age.since.before.code.dur`: `age` and `since` in integer milliseconds or `-` when absent, `before`
the count, `code` three letters (origin `s` or `r`, transport `U` or `T`, outcome `c`, `o`, `e` or `d`), `dur` integer milliseconds.
When no dial settled, nothing is written.

#### Scenario: Two dials settled
- **WHEN** one dial connected (queue age 93412 ms, reported 93412 ms before (origin `s`: the report and the push are one clock reading), no earlier dial, origin `s`, uTP, 412 ms) and one timed out (queue age 1500 ms, never reported, one earlier dial, origin `r`, TCP, 5003 ms) before a line
- **THEN** the line holds `2 dial(s) settled (connected 1, connect timeout 1, error 0, dropped 0), 1 repeat`, and ends `dials 93412.93412.0.sUc.412 1500.-.1.rTo.5003`

#### Scenario: Nothing settled
- **WHEN** no dial settled since the previous call
- **THEN** no line is written

### Requirement: A resume burst is a verified piece after the longest gap so far
`noteVerifiedForDialQueue(torrent, { askedAgoMs })` SHALL keep, per torrent, the time and the `_numConns` of the last verified piece
and the longest gap between two verified pieces so far. When a verified piece arrives after a gap longer than every earlier gap of
that torrent (the first piece of a torrent has no gap and starts nothing), it SHALL open a burst with the target `_numConns` seen at the
last verified piece before the gap and the start `max(time of that piece, now - askedAgoMs)`, close an earlier burst that never reached its
target, and write:

1. `dial-queue: [<infohash8>] resume: first piece after <G>s without one, the longest gap of this torrent so far (<P>s before); connected <n> now, <p> at the last piece before the gap; first block of this piece asked <A>s before; queue <Q>, dialling <D>`
2. when the replaced burst had not reached its target, before line 1: `dial-queue: [<infohash8>] resume: the previous burst never reached <p>; highest connected count <m> in <T>s`
3. the first time `_numConns` is at or above the target after the start (checked at the start, in the `_drain` wrapper and at each dialled peer's `connect`): `dial-queue: [<infohash8>] resume: connected count reached <p> after <T>s; connected <n>, queue <Q>, dialling <D>`.

All seconds have one decimal. A gap not longer than the longest so far starts nothing.

#### Scenario: A pause longer than any gap before
- **WHEN** pieces were verified 0.2 s and 0.5 s apart, then 600 s pass, then a piece is verified
- **THEN** the burst line says `first piece after 600.0s without one, the longest gap of this torrent so far (0.5s before)`

#### Scenario: A shorter stall
- **WHEN** a piece is verified after 0.3 s and the longest gap so far is 0.5 s
- **THEN** no resume line is written

#### Scenario: The count is already back
- **WHEN** `_numConns` at the burst start is not below the target
- **THEN** the `reached` line follows with `after 0.0s`

#### Scenario: The count is reached by a dial
- **WHEN** a dialled peer connects and `_numConns` becomes the target 11 s after the burst start
- **THEN** the `reached` line says `reached 22 after 11.0s` (for target 22)

### Requirement: The heap cost of a queued entry is measured by a controlled allocation
`measureQueuedEntryHeap(torrent, { collect, heapUsed, now })` SHALL, synchronously: call `collect()` and read `heapUsed()`
(a), call `collect()` and read it again (b), build one clone of every entry of `torrent._queue` (its class's static factory for its
own transport with a fresh copy of the address string, the torrent's `throttleGroups`, the entry's `source`; registered with
`torrent._registerPeer` called on a scratch object, and pushed to a scratch queue), call `collect()` and read `heapUsed()` (c), release
the clones and return the entry count M, `c - b`, `(c - b) / M` and `b - a`. It SHALL not call `_drain`, start a timer or open a socket,
and SHALL not change the torrent. With an empty queue it SHALL return null.

`reportDialQueue(torrent)` SHALL run it, and write
`dial-queue: [<infohash8>] heap per queued entry: <M> queued entries cloned, heap +<c-b> B after a full collection = <per> B per entry; two collections with nothing between differ by <b-a> B; took <ms> ms; queue <Q>, address records <A>`
(integers), only when a verified piece has been seen and the time since the last one is longer than the longest gap so far (the torrent is
in a pause by the burst rule) and the queue is not empty. Where no collection function can be obtained it SHALL write once per torrent
`dial-queue: [<infohash8>] heap per queued entry: not measured, no way to run a collection here`.

#### Scenario: Arithmetic
- **WHEN** `heapUsed` returns 1000000, 1000040 and 2180040 and the queue holds 1000 entries
- **THEN** the result is M 1000, `c - b` 1180000, 1180 per entry, noise 40

#### Scenario: Not during the first-frame wait
- **WHEN** no piece was ever verified
- **THEN** no measurement runs

#### Scenario: Not while data flows
- **WHEN** the time since the last verified piece is not longer than the longest gap so far
- **THEN** no measurement runs

#### Scenario: Nothing is dialled
- **WHEN** a measurement runs on a torrent whose queue holds peers
- **THEN** the queue, `_peers` and `_numConns` of the torrent are unchanged and no `_drain` call was made

### Requirement: The measurement changes no behaviour
With `measureDialQueue` installed, `_drain`, `addPeer`, `_queue.push`, `removePeer` and a peer's `destroy` SHALL do what they did without it:
the same entries in the same order are dialled under the same limit, and the same arguments reach the original calls.

#### Scenario: Order and results
- **WHEN** peers are pushed, drained and removed with and without the measurement installed
- **THEN** the queue contents, the dials taken and the return values are the same
