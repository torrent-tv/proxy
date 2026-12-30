# piece-completeness Specification

## Purpose
TBD - created by archiving change unmapped-tail-delay. Update Purpose after archive.

## Requirements

### Requirement: A track's end is stated only by its own packets

The packet index SHALL give an encoder input a `sourceEndSeconds` for a track only when the track is complete and its
end is stated by its own records. A track whose last record took its duration from the container's declared duration
(no later record exists, and the format and the track state none) has no stated end and SHALL give no
`sourceEndSeconds`. A track of any other reader is stated unless that reader marks it.

#### Scenario: An ASF track whose last record states no duration (AC-11)
- **GIVEN** a complete ASF index whose last audio record states no duration, and a container duration later than
  that record's `pts`
- **WHEN** `inputFor` is asked for the last piece (`endsWithSource: true`)
- **THEN** the input has no `sourceEndSeconds`

#### Scenario: An ASF track whose last record states its duration (AC-11)
- **GIVEN** a complete ASF index whose last audio record states a duration
- **WHEN** `inputFor` is asked for the last piece
- **THEN** `sourceEndSeconds` is that record's `pts` plus its duration

#### Scenario: A Matroska track follows the same rule (AC-11)
- **GIVEN** a complete Matroska index whose last audio block states no duration, and the same index with a stated
  duration
- **WHEN** `inputFor` is asked for the last piece
- **THEN** the first input has no `sourceEndSeconds` and the second has `pts` plus its duration

### Requirement: A stated end is compared on the clock of the produced samples

`intervalFailure` SHALL compare a stated source end `sourceEnds[kind]` with the produced samples on the muxer's
clock: `through = min(cut, sourceEnds[kind] + trackShift)`, where `cut = to + trackShift`. For the last piece of a
film (`endsWithSource`) a track whose input states no end for its kind SHALL NOT be refused for stopping before the
cut, only for running past the interval.

#### Scenario: The last audio piece of the field film (AC-11)
- **GIVEN** the interval 3164 to 3164.243 s of the last piece, a shift of -1024/48000 s, one produced range of
  151870976 to 151879568 ticks (timescale 48000, production frame 1024), and `endsWithSource: true`
- **WHEN** `intervalFailure` judges it with no `sourceEnds`
- **THEN** the piece is complete
- **AND GIVEN** `sourceEnds.soun` 3164.179 (the sound's end on the source clock) **THEN** the piece is complete
- **AND GIVEN** `sourceEnds.soun` 3164.243 **THEN** the piece is refused with `segment-end-outside-interval-soun`

#### Scenario: The comparison is on one clock (AC-11)
- **GIVEN** a shift of -2048/48000 s (two frames), an interval whose cut is later than the stated end, a produced
  range that ends where the stated end moved by the shift is, and `endsWithSource: true`
- **WHEN** `intervalFailure` judges it
- **THEN** the piece is complete (compared with the end unmoved, it would be refused for stopping two frames short)

### Requirement: A refused piece's log line names the end it was held to

The warning `encode: not publishing piece <n> of <address>: ...` SHALL, for a piece that has an interval,
end with `sourceEnds=<json>` of the `sourceEnds` the judge was given (`{}` when none).

#### Scenario: The warning carries the ends (AC-12)
- **GIVEN** a last piece refused with a stated end of 3164.243 for sound, and a captured logger
- **WHEN** the piece is judged
- **THEN** the warning ends with `sourceEnds={"soun":3164.243}`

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

### Requirement: The evidence of a copied picture is taken as it is written

The evidence that a closed copied piece is compared with SHALL be taken from the bytes given to the encoder, while they are
given, and SHALL be one digest over the pictures in order and a record of 17 bytes for each. No picture SHALL be read or hashed
before the writing begins, and the thread SHALL be offered back after each 64 KiB written, by the turns of
`utils/take-turns.js`. A piece whose input was not
written whole SHALL be refused.

#### Scenario: Many pictures in few bytes
- **WHEN** a copied piece of 4 000 000 pictures of one byte needs a proof
- **THEN** its evidence is 68 000 000 bytes of reserved buffers, and other work runs while it is taken

#### Scenario: Large pictures
- **WHEN** a copied picture is 1 MiB long
- **THEN** it is hashed and written in parts of at most 64 KiB, and the encoder is given the same bytes

#### Scenario: Bytes that belong to another picture
- **WHEN** the closed samples hold the bytes of the input in order, and one of them begins a byte later than its picture
- **THEN** the piece is refused as `copy-boundary-sample-identity`

#### Scenario: A duration worked out again
- **WHEN** a picture's duration is worked out anew after the picture was written
- **THEN** the closed piece is compared with the duration that was written

#### Scenario: An input that was not written whole
- **WHEN** a run ends after half the pictures of its input were written, and the encoder closes a file
- **THEN** the piece is refused as `copy-boundary-source-identity-unavailable`

#### Scenario: No picture outside the cuts
- **WHEN** every picture of a copied piece is shown between its cuts
- **THEN** no evidence is taken, and the piece is judged by its intervals

### Requirement: A closed piece is read in turns

The samples and boxes of a closed file SHALL be walked over its bytes, and no object SHALL be kept for any of them. In each
walk the thread SHALL be offered back at least after each 4096 boxes and after each 4096 samples, the two counted apart, by
the turns of `utils/take-turns.js`. A piece with fewer than 4096 samples and fewer than 4096 boxes SHALL be published in the
turn in which it was before.

#### Scenario: Many pictures in one piece
- **WHEN** a closed copied piece of 400 000 pictures needs a proof
- **THEN** other work runs while it is read and proved, and the piece is published with the record it had before

#### Scenario: A fragment for each picture
- **WHEN** a closed piece holds 100 000 fragments of one picture each
- **THEN** other work runs while it is read, and no object is kept for any of them

#### Scenario: An ordinary piece
- **WHEN** the encoder names the file after a piece of 96 pictures
- **THEN** the piece is published before the turn of that name ends

### Requirement: Every step up to the publication is read in turns

The turns SHALL be offered in every step from the encoder's name for the file to the piece's publication: the rewriting of a
piece with sound or without leading pictures, its media ranges, its proof, the ranges of the pieces beside it, and the leading
pictures kept from a file that is not published.

#### Scenario: Many pictures and sound in one piece
- **WHEN** a piece of 400 000 pictures carries its sound
- **THEN** it is written with the sound cut at the published grid, and is published

### Requirement: What a run is told is answered in the order it came

While a closed piece is read, the names of files closed after it, our stop and the end of the process SHALL wait for its
publication or refusal, and SHALL then be answered one after another. The signal of a stop SHALL be sent at once, and the run
SHALL count as stopping from then. The time of a closed piece SHALL be when its name came, and the time of a run's end when
its process ended.

#### Scenario: The next files close meanwhile
- **WHEN** files 2, 3 and 4 are named while piece 1 is read
- **THEN** piece 1 is published first, then 2, then 3, each against the file named after it

#### Scenario: A stop meanwhile
- **WHEN** a run is stopped while piece 1 is read, file 2 was named before the stop, and file 3 is flushed after it
- **THEN** the process is signalled at once, pieces 1 and 2 are published, file 3 is not, and the run ends as stopped after them

#### Scenario: The process ends meanwhile
- **WHEN** the process ends while its last piece is read
- **THEN** the run counts as alive and cannot be suspended until that piece is published, and then ends as complete

#### Scenario: Refused after a stop
- **WHEN** a piece read since before a stop proves not to be whole after it
- **THEN** the piece is not published and the run ends as stopped, not as failed

### Requirement: The verdict and the publication are one turn

What another run or a request can change while a piece is read SHALL be asked after the last place where the thread is
handed back: which pieces stand beside it, and their ranges. Between that and the served name nothing else SHALL run.

#### Scenario: A neighbour is published meanwhile
- **WHEN** another run publishes piece 2 while piece 1 is read
- **THEN** piece 1 is judged against that piece 2 before it is published

### Requirement: The samples of a proved piece are read once

The store SHALL take the ranges of a proved piece from its publication where the record names its address, its number, its run
and those ranges, and the digest of the record is that of the bytes stored. It SHALL read the samples itself where it holds no
such ranges, as for a piece left by an earlier process.

#### Scenario: A publication
- **WHEN** a proved piece is published
- **THEN** its samples are not read by the store, and its ranges are those the encoding judged

#### Scenario: Other bytes under the same record
- **WHEN** the bytes to be published differ from those the record was made of
- **THEN** the publication is refused, and the piece served before under that name stays

#### Scenario: After a restart
- **WHEN** a store is started over a directory with a proved piece
- **THEN** the piece is available after its samples were read and agree with its record
