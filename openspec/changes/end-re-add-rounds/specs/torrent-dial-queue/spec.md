## ADDED Requirements

### Requirement: A failed TCP fallback ends the round of its address
When a dial of a measured torrent settles as connect timeout or error, and the dialled peer was pushed with origin `r` (a peer with no origin stamp counts as `r`, as the measurement reads it) and has `retries === 0` at the settle, the address's record SHALL keep the time that dial was taken as its round end. A dial of the address that connects SHALL clear the round end. A dial that settles as dropped SHALL change nothing.

#### Scenario: The fallback times out
- **WHEN** a peer re-added outside `addPeer` with `retries` set to 0 after the call is dialled at clock 5000 and destroyed with `connect timeout`
- **THEN** its address's round end is 5000

#### Scenario: A retry inside the round fails
- **WHEN** a peer re-added outside `addPeer` with `retries` 2 fails with an error
- **THEN** the round end of its address is unchanged

#### Scenario: A reported peer fails
- **WHEN** a peer queued by `addPeer` (origin `s`, `retries` 0) times out
- **THEN** the round end of its address is unchanged

#### Scenario: The address connects later
- **WHEN** an address has a round end and a later dial of it emits `connect`
- **THEN** it has no round end

### Requirement: A re-add after a round end is refused until a source reports the address
`limitReAddRounds(torrent)` SHALL wrap the torrent's `_addPeer` once. A call with a string address made while no `addPeer` call is on the stack SHALL be refused when the torrent is neither destroyed nor paused, its `_peers` has no entry for the address, and the address has a round end and no report time at or after it (`reportedAt === null || reportedAt < roundEndedAt`, design D1): it SHALL return `null`, not call the original, delete the address's record and count one refusal.

#### Scenario: Second round refused
- **WHEN** the close handler re-adds an address whose TCP fallback timed out and no source reported it since that dial was taken
- **THEN** `_addPeer` returns `null`, nothing is pushed, `_peers` has no entry for it, the address has no record and the refusals count 1

#### Scenario: Another chain of the same address is live
- **WHEN** a source report was accepted during a reconnect wait, so a second peer of the address is queued or dialling, and the first chain's re-add comes after its round end with no later report
- **THEN** the re-add calls the original, the address's record is kept and the refusals count is unchanged

#### Scenario: A paused or destroyed torrent
- **WHEN** a re-add after a round end with no later report comes while the torrent is paused, or after it is destroyed
- **THEN** the re-add calls the original, the record is kept and the refusals count is unchanged

#### Scenario: A report after the round end lets the re-add through
- **WHEN** a source repeated the address (a refused `addPeer` of a known address) after its fallback dial was taken
- **THEN** the re-add calls the original and returns its result

#### Scenario: The next report starts a new round
- **WHEN** after a refusal `addPeer` is called with the same address
- **THEN** WebTorrent queues it, it is stamped with origin `s` and its new record has no dials and no round end

### Requirement: Every other `_addPeer` call is passed through
The `_addPeer` wrapper SHALL call the original with the same arguments and return its result for every call the previous requirement does not refuse: a call inside `addPeer`, a non-string address, and every re-add that fails one of its conditions or whose address has no record. It SHALL count one admitted re-add when such a re-add returns a peer. Installing it twice SHALL change nothing; on a torrent `measureDialQueue` has not measured it SHALL install nothing.

#### Scenario: A re-add of an address with no record
- **WHEN** the close handler re-adds an address the measurement holds no record for
- **THEN** the re-add calls the original and returns its result

#### Scenario: Round inside one report
- **WHEN** a reported address times out over uTP four times (its reported dial and three re-adds) and its TCP fallback is re-added
- **THEN** all four re-adds reach the original and the admitted count is 4

#### Scenario: A live peer reconnects
- **WHEN** a peer that connected closes and is re-added, whatever its `retries`
- **THEN** the re-add reaches the original

#### Scenario: Same results without a round end
- **WHEN** the same script of reports, dials, connects and closes runs on a torrent with the wrapper and on one without, and no fallback fails
- **THEN** the queue contents, the dials taken and every return value are the same

#### Scenario: Not measured
- **WHEN** `limitReAddRounds` is called on a torrent without `measureDialQueue`
- **THEN** its `_addPeer` is the original

### Requirement: The pool limits re-add rounds on every torrent it adds
At both `client.add` sites of `services/torrent/torrent-pool.js` the pool SHALL call `limitReAddRounds(torrent)` right after `measureDialQueue(torrent, ...)`, before any peer is added.

#### Scenario: Both sites
- **WHEN** the source of `torrent-pool.js` is read
- **THEN** each `measureDialQueue(` call is followed by `limitReAddRounds(` on the same torrent

### Requirement: The round this rule ends is the one WebTorrent defines
The rule SHALL rest on three properties of the installed WebTorrent: the close handler re-adds the TCP fallback with `retries = 0` and every other re-add with `retries + 1`, a `Peer` starts with `retries = 0`, and `retries` is reset to 0 only on a received handshake.

#### Scenario: Installed WebTorrent read
- **WHEN** `node_modules/webtorrent/lib/torrent.js` and `lib/peer.js` are read as text
- **THEN** `torrent.js` has `if (newPeer) newPeer.retries = 0` inside the `retries >= RECONNECT_WAIT.length` branch and `newPeer.retries = peer.retries + 1` in the timer, and `peer.js` sets `this.retries = 0` in the constructor and after the handshake only
