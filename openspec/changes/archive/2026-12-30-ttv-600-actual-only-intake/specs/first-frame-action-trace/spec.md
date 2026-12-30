## MODIFIED Requirements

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

#### Scenario: The legacy wait ended before a native fragment request
- **WHEN** a current viewer sends a native fragment request with a valid actual delivery context and no legacy wait headers
- **THEN** the proxy SHALL observe local HTTP, output, read and representation work only after matching the current viewer and exact admitted forwarding occurrence
- **AND** it SHALL NOT invent a legacy wait or attempt, borrow a different viewer's or seek's evidence, or change the response; ordinary actual-only output requests SHALL NOT displace opening demand or manufacture an opening-ledger loss.

#### Scenario: Local HTTP reaches EOF at the enclosing request terminal
- **WHEN** an admitted request has an observed start, local EOF and a matching enclosing end or discard with the same disposition and HTTP status when present
- **THEN** both terminal facts SHALL remain visible, but the exact closed request interval SHALL be measured once, with equal sum and union for that one interval
- **AND** a failed response (including HTTP 202 or 503) or a cancelled socket SHALL keep that disposition, not imply success
- **AND** a missing or contradictory enclosing terminal SHALL leave the interval open and the group incomplete; no other request or clock SHALL supply that end.
