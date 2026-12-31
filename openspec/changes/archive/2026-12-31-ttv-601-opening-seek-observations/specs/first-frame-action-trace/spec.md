## ADDED Requirements

### Requirement: Readiness and subtitle observations retain the evidence of each response

For an opted-in progress request with validated action context, the proxy SHALL
record the disposition and reuse of the readiness result. Results SHALL have
opaque owner-scoped identities. Each reply SHALL keep the request's original
action revision and adopted seek. A computed result SHALL retain its measured
service interval separately from the delay origin and the stated delay.
Running and retained replies SHALL name the underlying result and SHALL omit
a new computation interval. The browser SHALL preserve permission, frame and
display observations as separate boundaries.

When a selected embedded subtitle uses an opted-in packet read, the proxy
SHALL expose the known packet list, unavailable ranges, completed packet
service and cue publication with bounded records. A subtitle selection can
become obsolete while the shared file read supplies cues. The observation
SHALL preserve that distinction. Browser cue installation and veto SHALL
remain separate observations.

A retained reply SHALL name its in-flight predecessor when another request
joined a recheck that reused the retained result. A failed source read SHALL
preserve the stated origin of a fallback verdict when it has one. Replay
SHALL identify absent action, request and result evidence. A selected
subtitle packet list SHALL expose exact bounded packet ordinals. The
publication count and revision SHALL describe changes accepted by the cue
store. An installation without a shared revision SHALL leave its publication
link unresolved.

#### Scenario: Another poll sees a running or retained result

- **WHEN** a request joins a running calculation or receives a retained readiness delay
- **THEN** its trace row identifies the same underlying result without a new computation interval
- **AND** a retained delay retains the new origin from which the proxy stated it.

#### Scenario: A subtitle packet is unavailable

- **WHEN** the selected track has an indexed packet whose required bytes are unavailable
- **THEN** the trace retains the list and the missing range
- **AND** it has no completed read or publication for that unsuccessful work.

#### Scenario: Trace records arrive out of order or conflict

- **WHEN** delivery reorders or repeats observation rows
- **THEN** replay retains the owner-local order and coalesces identical duplicates
- **AND** a disputed slot does not supply an observation.
