## ADDED Requirements

### Requirement: Copied-video excursions are validated against the admitted decode slice

For fMP4 video copied from packet-index input, the requested piece's
admitted decode-order records SHALL determine whether its presentation
excursion across a cut is legitimate. In a slice with an excursion, all
ordered closed output samples SHALL be matched against the admitted source
identities, timestamps on the produced sample clock, sync and excursion
durations with only stated and measured conversion uncertainty. Sample data
must be wholly present. A missing, duplicate, wrong or unproved sample
SHALL NOT authorize an excursion, even if ordinary interval geometry would
otherwise pass. The actual presentation ranges SHALL remain unchanged.
Other input modes and piece completeness checks retain their behavior.

#### Scenario: An admitted preceding sample presents after the shared cut

- **GIVEN** a sync-bounded copy slice at 11988 ticks/s, with an admitted
  preceding non-sync record at PTS 121600 of duration 1 and a requested
  cut at 121200
- **WHEN** the closed copied output contains exactly the admitted records
  in decode order and the actual measured placement of that record
- **THEN** the legitimate presentation excursion beyond that cut does not
  cause a refusal, even when it exceeds the ordinary frame allowance
- **AND** the actual output range remains on its measured clock.

#### Scenario: Ordinary geometry cannot hide a missing copied record

- **WHEN** the admitted slice requires such an excursion and the closed
  output omits, duplicates, replaces, reorders, corrupts or mistimes a
  required record, or its sync or source-authorized excursion/final duration differs
  outside measured clock conversion, or a reconstructed interior
  duration exceeds its guarded continuity authority
- **THEN** it is refused rather than receiving the copy-boundary exception,
  regardless of ordinary interval geometry.

#### Scenario: Adjacent copied pieces have a legitimate shared excursion

- **WHEN** two validated pieces at the same shared cut have actual
  presentation overlap attributable to exact admitted reordered records
- **THEN** the neighbor judge explains only that overlap using the proved
  source-authorized excursion and ordinary residual frame allowance
- **AND** it does so in either publication order and after reread/adoption
  of a previously published verified piece
- **AND** an unexplained discontinuity, true gap, different piece/cut/track
  proof or unknown proof cannot authorize an exception.

#### Scenario: Appended packet inputs close as distinct pieces

- **WHEN** an encoder run admits successive packet inputs for adjacent pieces
- **THEN** each closed piece is checked against its own admitted slice
- **AND** transient evidence is released at its lifecycle boundary, not
  retained as source payload or reused for another piece.

#### Scenario: Existing output modes

- **WHEN** publishing ordinary ordered output, original-file copy,
  transcoded video or audio
- **THEN** existing strict completeness and neighbor semantics remain.

#### Scenario: Every sample's duration constrains proof and continuity

- **WHEN** an exceptional admitted copy slice is validated
- **THEN** source-authorized excursion and final durations retain strict
  measured clock conversion, while reconstructed interior decode durations
  cannot create coverage beyond their source-supported guarded components
- **AND** piece start/end/gaps, shift and neighbors use an independently
  source-derived continuity allowance, never an inflated candidate frame
- **AND** actual raw ranges and extrema stay intact, and a valid
  reconstructed duration within a guarded component grants no new allowance.

#### Scenario: Persisted boundary evidence is complete and bound to the piece

- **WHEN** a previously published verified copy piece is read or adopted
- **THEN** its complete typed proof, both cuts, track/clock/range facts,
  producer provenance and actual byte digest are validated by the same
  proof contract before an excursion is authorized
- **AND** missing required, corrupt, stale or mismatched metadata, including a
  changed run or unused boundary field, cannot grant an excursion or
  unlock the legacy leading-picture fallback; genuinely never-required
  ordinary absence retains existing behavior
- **AND** required proof persistence failure does not silently publish an
  exceptional piece without its proof.

#### Scenario: Proof metadata participates in the existing disk holder

- **WHEN** the store publishes, adopts, replaces, removes or sweeps copy
  proof metadata
- **THEN** actual held/reclaimed disk bytes include the metadata, with
  failed removal bytes remaining held
- **AND** metadata is not counted as media segments or transferred media
  bytes for throughput/peak-size forecasting.

#### Scenario: Malformed fragment structure is not an identity proof

- **WHEN** a purported copy fragment contains invalid declarations,
  unsupported versions, missing optional fields, ill-formed box boundaries
  or a malformed trailing/nested suffix after otherwise valid samples
- **THEN** strict sample proof rejects the malformed structure rather than
  relying on earlier valid samples
- **AND** well-formed 32/64-bit headers, supported full boxes, declared
  defaults and signed composition remain valid.

#### Scenario: An ordinary replacement of an exceptional piece fails

- **GIVEN** an existing served piece with a required verified boundary proof
- **WHEN** an attempted ordinary replacement fails to rename the new
  media into its served name
- **THEN** the unchanged served exceptional bytes retain their matching
  proof or a present-invalid marker, never ordinary legacy absence
- **AND** proof retirement occurs only after media replacement succeeds
- **AND** a failure or interruption cannot yield a valid mismatched
  proof, stale cache authority or false disk accounting.

#### Scenario: Strict copy proof requires actual declarations and decode progression

- **WHEN** a candidate has a nonexistent sample-description reference,
  malformed or missing declared entries, an unsupported non-affine edit
  or overlapping/backward decode origin for the same track across fragments
- **THEN** it cannot prove the admitted sample slice even when payload,
  presentation positions and durations otherwise match
- **AND** valid declared defaults, explicit selection and nonoverlapping
  reconstructed output decode progression remain supported.

#### Scenario: Proof admission is bounded before materialization

- **WHEN** exceptional/proof-bearing close or stored read has malformed
  declared sample counts/sizes or repeated/overlapping payload offsets
- **THEN** shared strict preflight refuses it before building per-sample
  or range arrays, including a default-width run with many declared
  samples and aggregate malformed runs
- **AND** valid disjoint payload runs/defaults remain supported without
  an arbitrary count or memory cap or a second parser.

#### Scenario: Required proof and physical media have one serving authority

- **WHEN** exceptional copy media requires a durable proof
- **THEN** its durable identity distinguishes it from ordinary never-required
  absence across a process interruption or adoption, including missing
  metadata and same-byte ordinary replacement with failed retirement
- **AND** invalid or missing required proof, or any mismatched present
  evidence, cannot be advertised as ready, served or unlock a legacy
  leading fallback
- **AND** SegmentStore's one available-path authority drives all query,
  wait, event, serving and readiness paths, while its physical holder
  still measures and removes actual unavailable media/metadata bytes
- **AND** durable identity metadata is not validated or transferred as
  media; actual published original media bytes, timestamps and offsets
  remain unchanged.

#### Scenario: Publication failure is consistent across interruption and adoption

- **WHEN** media rename succeeds but proof retirement fails, or a new
  exceptional proof no longer matches unchanged old media after rename
  refusal
- **THEN** the failed/mismatched pair remains unavailable in both immediate
  queries and fresh adoption until replaced, regardless of physical files
- **AND** an intact prior valid pair remains available when its rename
  failed, and successful ordinary/exceptional/self-named publication
  remains available and serves original bytes.

#### Scenario: An available recovered pair is observed before its watch

- **GIVEN** a required pair was unavailable with a registered reader
- **WHEN** a query discovers the restored valid pair before its watch
  notification
- **THEN** the authoritative unavailable-to-available transition resolves
  the waiter and emits the corresponding publication event once
- **AND** later watch notifications of the unchanged available pair do
  not repeat that publication event.

#### Scenario: Known proof-only media returns before its watch

- **GIVEN** a known required pair lost its media but its proof file remains
- **WHEN** exact matching media returns before a watch notification
- **THEN** point and bulk reconciliation discover the actual restored pair,
  account actual bytes and resolve readiness and registered waiters through
  the same available-path transition exactly once.

#### Scenario: An ordinary known piece acquires invalid-present proof

- **WHEN** a proof-capable ordinary piece gains a mismatched or invalid
  proof file before its watch notification
- **THEN** bulk and point readiness agree that it is unavailable and
  physical metadata bytes are accounted
- **AND** unchanged ordinary media is not repeatedly read or hashed to
  reconcile proof stamps, while proof-incapable known watched formats
  retain their previous no-I/O readiness path.

#### Scenario: Private storage identity is disjoint from raw media

- **WHEN** valid ordinary BMFF payload contains bytes which mimic a
  proof-envelope signature at its end, or a valid required piece has a
  terminal size-zero mdat
- **THEN** ordinary media is never mistaken for a required envelope and
  required stored media unwraps to its exact original valid bytes
- **AND** durable identity is outside actual media grammar rather than
  identified from a suffix of arbitrary sample payload
- **AND** a malformed recognized private envelope cannot authorize
  ordinary absence or leak into actual parsing, digest or transfer.
