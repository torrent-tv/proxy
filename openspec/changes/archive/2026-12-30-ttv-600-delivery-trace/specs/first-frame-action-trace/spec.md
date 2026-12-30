## ADDED Requirements

### Requirement: Delivery evidence names owning operations without changing work

The opt-in actual-evidence stream SHALL distinguish each row at its actual
owner. Demand, retained items, physical attempts, logical items, output
lifetimes and buffer lifetimes SHALL have separate identities. A retry SHALL
NOT adopt an earlier request's outcome. Releases SHALL name their observed
predecessor or the missing observable. Scheduling, forecast, routing, playback
and continuity SHALL NOT consume these diagnostics.

#### Scenario: The output is allocated but the requested material is not yet ready
- **WHEN** a viewer allocation/reuse returns before a physical list or fragment arrives, or adopts an updated position during allocation
- **THEN** the exact allocation, current adopted seek and later material-readiness edges SHALL be different observations
- **AND** no retired allocation seek POST, synthetic delay, or false publication SHALL be introduced.

#### Scenario: Configuration allows sound but does not prove it
- **WHEN** a real allocation admits a viewer to the current source and output
- **THEN** B1 SHALL distinguish known-empty inventory, a known selected separate track, a known muxed track, and unknown inventory or selection
- **AND** a route's configured capability SHALL NOT prove sound membership without the owner's cached inventory and selection.

#### Scenario: Init exists only on the proxy
- **WHEN** retained, newly written, first-piece derived, pending-unknown or page-held initialization alternatives occur
- **THEN** proxy material, accepted delivery and page-held proof SHALL remain separate
- **AND** required unknown bytes SHALL NOT become zero or qualify as received.

#### Scenario: The held init or fragment is rechecked by its serving owner
- **WHEN** a local read returns no bytes or its format judges the material short
- **THEN** missing bytes SHALL NOT be reported as a successful read, and a negative judgement SHALL distinguish servable short material from rejected short material
- **AND** a held init SHALL release only when its actual output and request recheck obtains usable bytes, referencing its matching observed publication or naming the missing publication
- **AND** a generic wake, another piece or another output lifetime SHALL NOT be treated as the init's publication.

### Requirement: Shared-channel evidence separates useful and physical work

The trace SHALL distinguish local wait, application handoff, native backlog,
receipt and acceptance. Cross-owner scope SHALL use only a validated native
attempt and lane or actual HTTP witnesses. Competing traffic SHALL NOT satisfy
eligible bytes for a replacement. Byte counters SHALL remain in one observing
epoch and layer. Unobservable native internals SHALL be bounded or unknown.

#### Scenario: A partial response is cancelled while a control/report message passes
- **WHEN** old bytes continue or are delivered late, a retry is issued, and the current channel carries overlapping media/control
- **THEN** useful completion SHALL require the new attempt's own validated body
- **AND** accepted load, physical traffic, staged reads and drained/aborted wait SHALL NOT alias
- **AND** a logical C2 replica report and B2 accounting SHALL NOT duplicate a physical message or fabricate a per-report HTTP acknowledgement.

#### Scenario: The native callback hands off an ordinary frame before any final marker
- **WHEN** an observed response has an encoded header, sampled ordinary binary frames and possibly a final marker
- **THEN** dispatch SHALL precede the native call and successful handoff SHALL be observed only after a true return for that occurrence
- **AND** headers, binary frames, cumulative attempted and admitted application bytes, payload bytes and backlog SHALL retain their separate meanings
- **AND** a matching ordinary browser receipt SHALL bound only the causally proven prefix, never completion without the actual final handoff, receipt and body admission.

#### Scenario: A replica report arrives on a lane used by another viewing action
- **WHEN** an authenticated report is applied or refused by the actual viewer/report owner
- **THEN** proxy observations SHALL reference the same packed envelope, authenticated consumer and owner disposition without borrowing page scope from a different request
- **AND** report admission, invalid/omitted demand, unavailable demand and accepted demand SHALL remain distinct without inventing request-ledger releases, a per-report reply or a full/reduced mode.

#### Scenario: The report owner has no current trace opt-in
- **WHEN** an authenticated replica report arrives without independent active opt-in on that native lane, or the opted-in store or seek has been replaced
- **THEN** the report SHALL be applied as usual without delivery records, delivery identifiers or trace-only work
- **AND** opt-in by another viewer or retired lane SHALL NOT authorize the report, nor SHALL the proxy inherit request scope.

#### Scenario: Local HTTP reaches EOF at the enclosing request terminal
- **WHEN** an admitted request has an observed start, local EOF and a matching enclosing end or discard with the same disposition and HTTP status when present
- **THEN** both terminal facts SHALL remain visible, but the exact closed request interval SHALL be measured once, with equal sum and union for that one interval
- **AND** a failed response (including HTTP 202 or 503) or a cancelled socket SHALL keep that disposition, not imply success
- **AND** a missing or contradictory enclosing terminal SHALL leave the interval open and the group incomplete; no other request or clock SHALL supply that end.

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
