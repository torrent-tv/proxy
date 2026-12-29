# Design

The detailed field diagnosis is in meta#604 comment 8185876652; sanitized
field evidence is in comment 8185820242. PacketIndex's decode selection is
correct, including #303: output range and source ticks match. The defect
is at the publication boundary, not the packet index. Check both the piece
interval and its neighbors. Do not remove the required sample or shift,
clip or change the actual media ranges delivered to readiness/playback.

## Ownership and proof

- The particular admitted input owns the authoritative selected record
  order, distinct identities, timestamps, durations and sync flags.
  Packet-input copied video is distinct from original-file copy and
  transcode. Establish whether the admitted slice contains a presentation
  excursion across a cut before looking at candidate geometry. An omitted
  excursion must not evade validation merely because it makes ordinary
  interval checks pass.
- At each run admission (initial and append), derive compact expected
  evidence for that specific piece, with the same identity/framing and
  clock conversion that MatroskaInput writes. Use the existing per-piece
  admission lifecycle in EncodeRuns alongside admittedInputKeys, not the
  first admitted object for every later piece. Do not retain source payload
  buffers or invent a second packet index. Clear transient proof when the
  input is withdrawn, fails or closes.
- A generic byte address/metadata fingerprint is not a payload identity.
  Compare ordered canonical sample payload digests, including distinct
  same-PTS records, using the existing packet framing normalization; if a
  conversion cannot establish identity, it cannot authorize an exception.
  Match count/order, source-authorized timestamps on the actual output
  clock, sync and relevant excursion duration. Account only for measured
  conversion and existing stated edit-position uncertainty: Matroska
  microsecond stamp plus separately rounded run origin, declared output
  timescale and actual mux fixture behavior. No arbitrary epsilon or
  candidate-derived tolerance.
- Measured with the synthetic real mux: on the 1000000 Hz clock, the
  last preceding sample's rounded BlockDuration is 83 ticks. The interior
  leading variant's 400/11988s sample has duration 33366 rather than its
  rounded BlockDuration of 33367. An interior decode step is the difference
  of separately rounded timestamps, bounded by the floor/ceiling first on
  the Matroska clock and then on the actual track clock. The last sample's
  duration is checked against its rounded BlockDuration, not this interval.
- Reuse the strict fMP4 sample/payload walk in presentation-segment.js
  and mp4-boxes.js behind the format interface; every decoded sample must
  be wholly backed by mdat. No independent MP4 parser. Merged presentation
  ranges by themselves cannot prove identity or packet count.
- piece-completeness.js is the publication judge. For the validated
  exceptional slice, allow only its proved source-authorized presentation
  excursion beyond the nominal cut; keep other start/end, internal gap,
  track and media validation unchanged. For neighbors, explain only actual
  negative overlap owing to independently proved matching excursions at
  the same shared cut, on their declared clocks, and retain ordinary
  residual allowance. Never excuse a positive gap, arbitrary overlap,
  different cut/track/run evidence, or invalid/unknown proof. Support both
  publication orders.
- Carry compact validated boundary proof with the existing media-range
  publication lifecycle. The store writes metadata atomically before renaming
  the piece, requiring its output address, index, working run tag and byte
  digest to match. It checks address, index and digest again on adoption's
  first read. A crash can leave unknown metadata but cannot authorize a
  different piece. Storage does not judge media. Raw actual ranges are
  preserved.
- At the existing judgment log edge, record piece index, result/count,
  requested cut, proved and actual bounds in output ticks, unexplained
  residual/reason and neighbor shared cut. Do not log hashes or payloads,
  filenames or tracker parameters.

## Verification

A real synthetic H.264 MOV fixture at 11988 Hz must independently prove the
six exact field records (including durations 1/399, two distinct records
with PTS 121600 and enclosing syncs). Exercise actual source packet index,
admission, Matroska writer, FFmpeg mux and real piece closure/publication
with fake torrent/storage; compare actual ordered output digests and clocks
to independent source observations. Use separate, combined and successive
admitted inputs, including extended assigned command fed only one input
and early stdin EOF as in the field. Test preceding and following pieces
and earlier neighbor; publication both orders and reread/adopt of a proven
neighbor. Include reordered leading-picture variant and retain ordinary
original-file open-GOP, copy, transcode and audio controls. Mutation
negative cases remove, duplicate, replace, reorder, alter time/duration/sync,
truncate malformed media; real discontinuity; absent or borrowed proof.
Measure the exact mux conversion rather than choosing an allowance.

## Round-two review corrections

See meta#604 comment 8186798042 for anchored findings and exact clock and
storage paths.

The real Matroska input carries PTS and rounded BlockDuration, not MOV
DTS. FFmpeg reconstructs decode timestamps and repairs equal/nonmonotone
DTS. A combined/leading output can therefore have legitimate interior
trun durations 1, 33365 or 66733 microseconds for nominal 400/11988s
source cadence. See measured trace and exact independent oracle in
meta#604 comment 8187091747. Every interior output trun duration is the
next mux DTS minus the current one; final output duration is the supplied
rounded BlockDuration. The synthetic oracle captures test-only FFmpeg
debug_ts muxer trace after DTS repair and independently asserts every
duration/count/order/source digest. It does not equate source DTS delta
with reconstructed DTS duration or introduce an arbitrary tolerance.

Use the reviewer's strict source-derived continuity alternative. Preserve
exact ordered identities, PTS, sync, final rounded BlockDuration and
source-authorized excursion-duration checks on measured clocks. For each
matched sample, the guarded judge-only extent is [actual start, actual
start + min(actual duration, sourceNominalCeil)], where the nominal ceiling
on output clock S is ceil(ceil(sourceDuration*1e6)*S/1000000). The trusted
frame is the maximum of these source-authored ceilings. Sort/merge guarded
intervals into continuity components joined only where gap <= trusted
frame (the ordinary one-frame policy). Every actual sample extent must
remain in its own guarded component, including an oversized reconstructed
duration; raw extrema must equal guarded extrema. A duration inside an
already source-supported component grants no extra authority. A forged
duration cannot create coverage across a genuine source-supported hole or
move the neighbor edge. The actual published ranges and measured media
frame remain unchanged for readiness, serving and storage.

Use guarded ranges and capped per-range/track allowance in the existing
piece judge, and min(actual productionFrame, trusted frame) for proved
sides of neighbor and first-cut shift judgment. Proof validation precedes
the shift or provides the trusted frame to it. Persist one canonical
positive continuityFrame in the complete versioned proof and checksum,
not per-packet data. On reread validate actual raw extrema and proof clock
and apply the attested source cap. The measured legitimate leading 66733us
fits a continuous guarded component, but source frame remains 33367us;
all measured raw and guarded extrema agree. A 900000us inflated sample
extends beyond its component and fails. Also prove that inflation inside
a valid component cannot enlarge the neighbor residual allowance.


Keep a compact durable sidecar owned by SegmentStore. Adoption across
restart deliberately retains completed output while source packet bytes and
admission proof may be evicted; rederivation from geometry cannot prove
identity, and reacquiring/encoding source defeats adoption. In-band BMFF
metadata would alter output and its digest, and a second registry duplicates
disk lifecycle. Use one complete versioned proof schema and validation via
the fMP4 format port, not a storage-to-encode import. Require supported
version, nonempty address and valid nonempty run tag, safe nonnegative
piece index, safe ordered microsecond cuts, positive integer track ID/scale,
signed canonical decimal first/last extrema, both canonical nonnegative
decimal excursions and lowercase SHA-256 media digest. At least one
authorized magnitude may be positive; a fully validated zero pair at
coarse clock has no allowance. Both sides are validated even when unused;
positive excursion agrees exactly with its own cut/actual range edge.
Bind all fields including run and byte digest with deterministic canonical
record checksum (fixed field order). The checksum detects stale/corrupt
metadata, not a hostile party deliberately rewriting metadata and checksum.
At publication validate working run tag, complete record and actual bytes;
seal atomically before media rename. At reread validate full schema and
checksum, raw digest, actual extrema/clock/track, expected address/index,
and both current timeline cuts at the judge. A missing proof cannot grant
an exception. Invalid present proof cannot become ordinary absent proof to
unlock legacy leading-picture handling. Required proof persistence fails
closed; ordinary replacement removes old proof. Changed bytes, provenance
or cuts cannot authorize a different piece.

Account actual proof/temp bytes within the existing HeldContents disk
holder. Keep raw media sizes and bandwidth/peak media piece calculations
media-only. Total held bytes, inventory, reclaimable/removal bytes reflect
media plus metadata actually held/deleted. Failed metadata operations
cannot yield false accounting or stale authority. Incrementally update
recognized metadata write/replace/watch/remove; initial refresh/adoption
cleans orphan/temp and counts retained bytes. Sweep includes metadata bytes
but not metadata as segments. No directory-wide reread or hash on each
budget/forecast read; preserve reader and eviction protection.

Reuse common BMFF walk with an explicit strict mode. It consumes known box
trees completely, rejects malformed/truncated headers/suffixes and invalid
extended sizes/unsafe bounds, exposes actual box header start (including
16-byte header), and propagates nested failures. Opaque mdat is not a tree.
Use strict traversal for copy proof sample and shared track-clock/edit
declarations, validate their versions/optional field/body/count bounds and
positive clocks. Validate tfhd v0 and legal flags, every optional field
including description index and base, tfdt v0/v1 exact size, trun v0/v1
legal flags, contradictory flags, count, field/cursor consumption, valid
context and no missing/duplicate required declaration. Every sample payload
lies in real top-level mdat. No proof of a fragment with omitted or malformed
suffix merely because earlier samples were valid. Ensure actual sample
timing and derived range/frame facts agree; no second parser. Preserve
well-formed multi-fragment, defaults, offsets, signed composition and
ordinary original-file presentation helpers.

The first full required CI found one test fixture helper duplication
(shared-test-helpers-guard.test.js:104). Use shared test/no-torrent/helpers/
mp4-file.js box builder; do not shadow it or relax the guard.

### Replacement failure lifecycle

The served media and its mandatory exceptional proof are one validity
relation. An ordinary replacement shall not retire the old proof until
the served-media rename succeeds; a refusal of that rename leaves the
old bytes and their proof. On interruption after a successful media
rename, a remaining old proof cannot validate new bytes and must be
treated as present-invalid rather than no proof. A failed cleanup must
not report bytes as reclaimed or leave a stale range cache/ordinary
authority; account the actual media and metadata state and do not announce
an exceptional or invalid replacement as a successful publication.
An exceptional replacement that has written new evidence but fails the
media rename may leave present-invalid evidence; it never strips proof
from unchanged old exceptional bytes. Keep atomic proof writes and existing
single store owner. Reproduce the injected served rename refusal and
preserve ordinary-success and metadata-failure controls.

## Round-three review corrections

See joined reviewer comment (exact 23c9bc21) and planner comment 8188070827.

### Strict sample admission before allocation

In strict proof mode read actual track stsd declarations/fully bounded
entries using shared box reader: one declaration per track, supported
full-box fields, nonzero declared count equal to complete entries,
minimum SampleEntry body, and valid selected default or override index.
Do not parse opaque codec-specific data beyond needed declaration bounds.
Strict edits accept only supported affine mapping (leading empty entries
and at most one real rate-1 entry, no later entry). Retain per-track prior
decode end across traf/moof, BigInt, refuse overlapping/backwards/duplicate
declared decode origins; allow nonoverlap and reconstructed output DTS,
never impose source DTS equality. Ordinary unaffected tolerant paths stay.

Preflight existing strict trun header/default/entry decoder before any
per-sample or per-range arrays. Compute bounded run descriptors, positive
durations/sizes, contiguous actual mdat payload intervals and decode ends,
using multiplication for defaults, bounded direct reads for variable
fields. Validate aggregate count and size across all tracks/runs against
actual total mdat bytes, expected video count when final proof applies,
and reject repeated/overlapping intervals sorted by offset. No chosen cap
or second independent parser. Materialize only after whole preflight
passes; reuse same strict sample facts for existing range/frame
aggregation. Exceptional/required proof raw rewrite inputs must preflight
before their own arrays (final expected count only after rewrite);
EncodeRuns chooses required-proof strict facts before any tolerant range
read. Stored required/invalid-present candidates validate strict sample
facts before any permissive sample walk. Ordinary unaffected mode remains.

### Durable obligation and one readiness authority

A required proof must be distinguishable from ordinary never-required
absence after restart even if the JSON proof is missing or a same-byte
ordinary replacement failed proof retirement. Keep the existing canonical
fMP4 file path and record owner. Store-owned fMP4 may carry a private
fixed-size durable proof-required store envelope bound to the complete
proof checksum, written to the working file before atomic media rename.
The later round-four refinement requires a disjoint raw-media identity,
not a payload-tail signature. It is not part of validated source/media bytes: the format
owns recognition and unwrapping, exact digest/sample parsing and every
served/header/rewrite path see precisely original media bytes, offsets
and mfra unchanged, and no private envelope may leak to any response. Only fMP4
requires it; unaffected formats/ordinary files remain identical. Verify
actual transfer equivalence through live production serving interface on
synthetic bytes, not merely a helper. All fMP4 media serving uses full
read/format rewrite (SegmentServing.js); centralize unwrap at an
existing owner/format boundary, not a second media parser. Ensure every
raw serving path including retained output and header derivation unwraps;
media/read/serve verifies current authoritative path/stamp and no stale
replacement authority. Physical accounting includes envelope; forecast
media sizes/peak/transfer only original available media. An equivalent
durable file identity is permitted only with same crash/restart/same-byte
semantics and unchanged canonical serving path/bytes.

Required marked media + matching complete sealed record + strict validated
actual media is available. Unmarked+absent record is ordinary; marked
missing/invalid/mismatched or unmarked+any record is unavailable, including
same-byte ordinary replacement with failed proof cleanup. PR base has no
released proof file to migrate. Write required envelope and proof before
media rename, ordinary rename before record retirement. Failed ordinary
rename keeps old pair; failed exceptional rename only keeps prior pair
available when still matching. Process interruption yields the same
availability derived from physical files, not a competing in-memory flag.
Metadata still physically held remains accounted/reclaimable.

SegmentStore byNumber remains sole available-path authority. Physical
media/metadata inventory and actual disk bytes remain tracked but not
ready. Reconcile synchronously in publish finally, refresh/adoption and
metadata/media watch/stamp events; invalidate cached ranges and relevant
index on changed validity; avoid full directory/hash per budget query.
Queries pathOf/isClosed/provenNumbers/waitFor, publication and watcher
events and actual SegmentServing/EncodeOrchestrator readiness all ask same
authority. Remove the physical path fallback for a media segment when
store says unavailable (SegmentServing.js:291–292), preserving playlist,
init and ordinary self-named behavior. Unavailable pair can be evicted
using physical inventory/path and correctly reported reclaimed bytes.
On current read of proof-bearing media use existing validation/stamp
owner, unwrap only after valid relation, never return the envelope or stale
authority. Missing required or any invalid-present proof cannot authorize
legacy fallback; ordinary never-required absence retains existing behavior.

### Documentation

Source-authorized excursion/final conversions strict; reconstructed
interior DTS durations guarded by source-supported components with
unchanged actual ranges/capped cadence. Clarify both normative scenarios,
and closure docs to name publication validity, not just filename. No
relaxation or unrelated ordinary parser hardening.

### Readiness recovery event ordering

The existing byNumber available-path transition is the recovery authority.
If a required proof/media pair was unavailable and a query reconciles it
to valid before the watch notification, registered waiters and publication
listeners must be notified at that same unavailable-to-available transition.
The later watch of the unchanged pair must not emit a duplicate event.
Do not use a separate ready/announced flag or polling. Reconcile actual
prior/next availability in the existing holder; notify once after complete
reconciliation (including refresh if applicable), not during a partially
built directory snapshot. Keep the existing successful explicit publish
and self-named muxer semantics, and do not notify unavailable/invalid
pairs. The independently reproduced failures are a pending waiter after
query-before-watch and duplicate identical onPublished on repeated watch.

## Round-four review corrections

Joined round-three exact review (3ea48771) confirms previous declaration,
preflight, source proof, serving and recovery fixes otherwise. Correct only
the following mirror cases and format identity/performance.

- The existing holder's known proof-associated indices comprise physical
  entries with proof/required state **and** retained actual proof-file
  metadata at an index whose media disappeared. Point reconciliation of
  a known proof-only index and bulk reconciliation must probe restored
  marked media even before a named watch, including a store-named output,
  using the same actual availability transition/wait/event owner. Do not
  probe arbitrary unknown numbers. Preserve actual accounting for retained
  sidecar and recovered media.
- An ordinary known fMP4 piece can acquire a proof sidecar before its
  watch. Bulk readiness/sizes/revision/held-byte consumers cannot report
  the old ordinary answer while point checks reject invalid-present proof.
  Inspect the known proof path stamp for ordinary proof-capable entries
  (no full ordinary media read/hash or directory listing), reconcile via
  existing held owner only when the association has changed or is unreadable,
  and use the same complete batch/transition notification. A proof-incapable
  format, including MPEG-TS, keeps the merged-base no-I/O known watched
  path and bulk behavior; capability is the existing format port, not a
  duplicated mode flag.
- A storage footer cannot be identified by the final bytes of arbitrary
  valid mdat payload. A legal terminal size-zero mdat also extends across
  an appended UUID. Use a private, fixed-size format-owned store envelope
  with a prefix disjoint from every valid raw BMFF first-box header (for
  example a reserved invalid-size prefix and version/checksum). This is
  storage encoding, never an actual MP4 box or bytes served/parsing/digested.
  Recognize the reserved prefix at the beginning only, malformed/truncated
  reserved prefix is invalid-present, not ordinary absence. Read only the
  fixed prefix for ordinary identification. Unwrap before all actual sample
  parsing/digest/transfer and verify unchanged original bytes/offsets/mfra;
  zero-size mdat remains original bytes with its original EOF after unwrap.
  Same required proof/record binding, atomic rename, missing/invalid and
  physical envelope accounting remain. No released old footer format
  exists on the base. An equivalent disjoint durable identity is acceptable
  with the same guarantees, no arbitrary payload signature detection.
- Correct closure documentation to distinguish a name/encoder closure from
  authoritative available path and matching required/present proof; missing
  required evidence is not ordinary never-required absence.
