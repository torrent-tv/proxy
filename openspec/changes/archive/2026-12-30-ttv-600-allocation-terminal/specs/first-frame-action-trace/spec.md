## MODIFIED Requirements

### Requirement: Replay isolates state and work through each observable cut

Replay SHALL reconstruct all 38 rows from admissible exact-scope evidence,
actual terminals or named gaps. It SHALL preserve original action time
separately from observation time. Demand, observed network progress and
unmatched Page work SHALL stay independent; invalid, repeated or regressing
evidence SHALL NOT inflate work. Replay SHALL NOT invent opaque future work.

#### Scenario: Known audio is already delivered, but not usable yet
- **WHEN** the required sound body is accepted and the matching picture timing has not yet released it
- **THEN** remaining link demand for that body SHALL be zero, the observed clock dependency blocked, and unfinished page processing unknown absent meaningful progress units
- **AND** a later valid wake, parse or append SHALL NOT satisfy the earlier cut.

#### Scenario: The MAIN clock releases alternate audio
- **WHEN** alternate audio actually consumes a current MAIN clock, from a cached wait or immediate use
- **THEN** replay SHALL require a current MAIN clock with its exact successful MAIN parse predecessor, matching player and continuity, and actual audio consumption; the MAIN and audio item, selection, track and fragment identities need not equal
- **AND** same-coordinate readiness without that parse SHALL NOT release cached audio, and direct use SHALL NOT fabricate a wait.

#### Scenario: Separate sound has its own current selection
- **WHEN** the current player's inventory terminal declares separate sound in the picture cut's scope
- **THEN** the sound selection SHALL be joined independently of the picture selection to the exact required audio item and its own exact buffer range
- **AND** missing sound, stale selections and ranges from another item or selection SHALL leave a scoped gap without erasing valid picture proof.

#### Scenario: An old audio switch and a muxed append
- **WHEN** an old same-slot audio owner reports completion after replacement, or a physical MAIN append carries both logical audio and video
- **THEN** old owner traffic SHALL NOT certify the current selection; the muxed append SHALL require both exact current logical memberships, and charge physical work once.

#### Scenario: A scoped or unscoped report or request ledger disposition joins another owner
- **WHEN** report admission or demand disposition follows a receipt, or a request-ledger owner omits an item identity
- **THEN** the report relation SHALL match exact owner, operation, wire, lane, association and authenticated consumer; a ledger release SHALL join only the exact current authenticated request and actual attempt
- **AND** all explicitly required items SHALL have their own evidence; neither a loader dispatch alone nor a same-scope but unrelated record SHALL satisfy demand.

#### Scenario: A position is observed or consumed during allocation
- **WHEN** an allocation-ready position cut names the current allocation operation
- **THEN** a successful consumed B4.alloc position terminal SHALL witness that cut, including position zero
- **AND** an observation alone or a future or unrelated terminal SHALL NOT witness it.

#### Scenario: Allocation is refused before media selection

- **WHEN** a terminal cut names the current browser allocation request after a terminal response
- **THEN** replay SHALL require the dispatch, receipt and refused end in that order, from the same browser owner, scope, operation, request, attempt and native wire, association and lane when present, with the verified original action
- **AND** a retryable, stale, mismatched or absent observation SHALL NOT witness the refusal, and replay SHALL NOT invent a media item or buffer.

#### Scenario: A current cut admits only its own proof
- **WHEN** another action, or late, cancelled, mismatched or ambiguous traffic is recorded beside this cut
- **THEN** replay SHALL require a real owning witness for each current required item or a named missing fact
- **AND** only current admissible operations or explicitly retained same-lifetime proof SHALL contribute; retained history SHALL NOT become new service.

#### Scenario: Recorded service overlaps or is serial
- **WHEN** replay sees the prescribed #259 independent release order, #260 serial/overlap cases, and the exact #262 parse/append envelopes
- **THEN** the independent fixture SHALL reach 11 s, the serial 2 s transfer + 1 s parse SHALL occupy 3 s, and the historical 72.7 ms sum and 45.6 ms union SHALL both reconstruct
- **AND** request-to-ack union SHALL NOT be reported as active processor time.

#### Scenario: Live open and seek are extracted from paired logs
- **WHEN** an installed matched revision produces eligible opt-in open and unbuffered-seek captures on the authorized Home Assistant fixture
- **THEN** each required item SHALL trace to current matching track buffer evidence or explicit terminal
- **AND** the report SHALL expose unresolved gaps and unavailable internals separately and compare trace-on and trace-off decisions, stalls and measured overhead with confounds stated.
