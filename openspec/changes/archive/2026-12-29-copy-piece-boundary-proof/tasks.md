# Tasks

- [x] Independent RED tests: field-shaped real mux output, publication
      and neighbor proof, lifecycle, adoption/re-read and negative controls.
- [x] Implement source-backed exceptional copy validation and logging.
- [ ] Targeted guarded tests, independent mutation pass, exact reviewed
      atomic head and Required checks.
- [ ] Release proxy/add-on; actual field AC3 on same source muted past
      14.114114114114114 seconds, publish preceding #1 and #2 and no error.

## Test plan: field correction (AC2/AC3)

### Scope and risk

High risk: the admitted packet slice and its framing/clock (ContainerFactory,
SegmentInputs, AdmittedInput, MatroskaInput, admitted-command), fMP4 sample
validation (presentation-segment, mp4-boxes, fmp4), and strict closure,
neighbor comparison and persistence (piece-completeness, EncodeRuns,
EncodeRun, SegmentStore). The synthetic MOV integration checks their
observable result together. The implementation may change only a subset
of those modules. Ordinary transcode, sound and original-file open-GOP
checks in the existing no-torrent suite continue to apply. The viewer,
network, storage budget, scheduler and release machinery are out of scope;
none participates in the source/output identity decision.

### Levels and exact commands

AC2 integration runs actual source parsing, held-byte admission, packet
writer, pinned FFmpeg and closed-media publication; fake only the torrent
and its available-byte boundary. Guard first:

    node scripts/check-tests-start-no-torrent.mjs
    node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/copy-piece-boundary-proof.test.js

AC2 unit checks run in the same guarded test file and command. They independently
state sample payloads, clocks, durations and neighboring ranges, with only the
format read boundary faked. The source/movie integration above remains the
authority for actual mux output.

AC3 end-to-end runs only on Home Assistant: restart into the released
proxy/add-on versions, play the same field source muted from the start
past 14.114114114114114s, correlate #1 and #2 closure/publication and
advancing presentation with the proxy and browser logs, with no ERROR.
No real torrent or browser is opened on the development machine.

### Cases

The independently probed source has the six specified records, distinct
hashes for both equal PTS records, declared sample durations and bounding
syncs. Confirm exact sample identity/order and measured tick positions
in the real closed outputs on the output clock, then exercise publication
with preceding, following and earlier pieces: independent runs in both
orders, a combined mux, successive admitted pieces, and an extended
assigned command whose only admitted input ends at EOF. Reread/adoption
must retain justified overlap without changing actual ranges.
Reject an excursion hidden by omitted sample even when ordinary range
geometry passes; duplicate, wrong payload, order, PTS, duration or sync,
and malformed/truncated mdat cannot establish the exception. A missing
or borrowed proof cannot explain a genuine discontinuity or shared cut
of another piece; a positive gap remains a gap. Leading reordered
pictures vary the start side. The ordinary ordered-copy, transcode,
audio and original-file open-GOP controls in the existing suite must
remain green. The real field source is not copied into test fixtures.
A single actual fMP4 video track suffices for the exceptional sample
check; existing multi-track and audio tests cover their independent
validation semantics.

The independent mutation pass also verifies count with an extra final
record (all earlier identities still match); Annex B length framing across
borrowed slices and non-byte-aligned payload normalization; leading-only and
duration-only excursions; unavailable source identity; declared track/clock
and range mismatch; independently rounded stamp/origin and exact interior
vs final duration; malformed sample clocks, flags and intact bytes outside
mdat. Mixed-clock junctions vary every proof binding independently, signed
residual in both directions, the exact frame boundary and a genuine positive
gap that would otherwise qualify for the legacy leading-picture exception.
The store cases independently vary output address, index, working run tag,
proof version and digest on publication/reread, reject failed metadata
writes, and verify cache/sidecar retirement, replacement and orphan sweep.
Run lifecycle cases inspect ownership at successive publications, the initial
origin of the appended input, missing admission, failed-run evidence release
and ordinary transcode admission. The existing original-file and audio
controls remain in their own test files.

### Rules and exit

The new red integration tests fail at the existing strict publication
boundary or its improper acceptance of an incomplete source slice,
not in fixture creation or missing interfaces. Generated media is
temporary, synthetic, deterministic, and never viewed; subprocesses
and tests have finite timeouts. Do not retry an unchanged failure.
The full pass/fail check is `npm test` (CI); no-torrent guard and targeted
red/green runs supply local evidence. No arbitrary clock tolerance.

## Test plan: round-two review corrections (AC2)

### Scope and risk

High risk: copy-boundary-proof/piece-completeness (duration and continuity,
typed evidence and both cuts); EncodeRuns (neighbor fallback); SegmentStore
(proof persistence and held disk lifecycle); fmp4/presentation-segment and
mp4-boxes (shared sample and track declarations). All are covered in
`test/no-torrent/copy-piece-boundary-proof.test.js`. The existing shared
fixture builder guard covers MP4 helper ownership. Other modes, original
file presentation, audio, release and network behavior remain covered by
their existing tests; no new viewer or torrent behavior is in scope.

### Levels and exact commands

AC2 unit proof tests independently supply source packet durations, actual
sample clocks and fixed range extrema. Integration uses the existing real
synthetic MOV/FFmpeg fixture, its declared output and a real temporary
SegmentStore, with fake availability at the torrent edge. The on-disk
files and sizes are the accounting oracle. Run with pinned binaries and
the guard:

    node scripts/check-tests-start-no-torrent.mjs
    FFMPEG_BIN=$HOME/Work/torrent-tv/proxy/node_modules/ffmpeg-static/ffmpeg FFPROBE_BIN=$HOME/Work/torrent-tv/proxy-ttv-604/node_modules/@ffprobe-installer/darwin-arm64/ffprobe node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/copy-piece-boundary-proof.test.js test/no-torrent/shared-test-helpers-guard.test.js

AC3 remains the field correction's post-release check above.

### Cases

The measured real mux control compares every declared sample duration
with FFmpeg's test-only post-monotonic-repair muxer DTS trace. Interior
duration is exactly the next traced DTS minus the current one; final
duration equals both traced duration and the independently rounded source
BlockDuration. Retain independent FFprobe count/order, hashes, sync and
PTS; separate, combined and successive admitted inputs, with and without
leading pictures, must include the measured 33367/1/33365 and 66733
interior steps. This control is green on the pre-correction implementation.

Independently authored source durations and fixed sample placement check
that source frame remains 33367 even when a legitimate 66733 reconstructed
duration is wholly within its guarded component. An inflated 900000
extent that reaches beyond its component is refused even when raw global
extrema are unchanged. Vary otherwise identical nominal and enlarged
interior durations inside a supported component: actual ranges stay
unchanged, but the independent neighbor residual, interval gap and
first-cut shift above 33367 cannot use the enlarged frame. Also check
a real shortened sample creating a gap and an actual raw extremum
beyond its guarded extremum. No arbitrary tolerance or weakened
excursion-duration and final-duration negative controls. For durable proof start with a
published real exceptional piece; test changed/empty run, missing unused
cut and excursion, noncanonical/coerced values, changed checksum, track,
clock, range and other existing binding negatives. Check both grid bounds,
and a genuine legacy-only leading gap with invalid present metadata. The
existing write-refusal and ordinary replacement tests remain the controls.

Measure media, proof and interrupted metadata files in a real temporary
directory across publish, remove, replacement, adoption, watch, sweep and
drop. Compare held/inventory/removal bytes, media sizes and peak and segment
counts against the files. Inject removal refusal for a metadata path
only; the still-held bytes must not be reported reclaimed. Ordinary media
sizes remain the throughput oracle.

Corrupt real fragment headers/version/flags, optional field declarations,
sample count and nested/top-level malformed suffixes (including extended
sizes), and init declarations. Check actual sample proof refusal, not a
second independent production parser. A valid extended header and the
existing real reordered samples/defaults are controls. Existing tests
remain responsible for missing sample payload and missing declarations.
No hostile recomputation of a checksum is modeled; it detects stale or
corrupt evidence, not an attacker controlling the disk.

### Rules and exit

Each new failing case is marked todo for AC2 and checked at its behavioral
boundary, not at a missing function. Controls remain green. All file
writes are temporary, process operations bounded and no real torrent
or network starts. Verify shared helpers guard and no-torrent guard.
Full CI exit is `npm test`; targeted red evidence is collected locally.

### Round-two mutation coverage

Use the same guarded targeted command, with the added test names selected by
`--test-name-pattern`. In addition to the controls above, vary the actual
first decoded timestamp and maximum duration independently of the range
reader. Refuse nonpositive and wrong final/excursion durations even if they
leave both extrema unchanged. Isolate start and end bounds of the interval
and the right-hand neighbor frame and its unshared grid cut. Verify the
complete schema with correctly sealed but invalid producer records as well
as stale checksums: the checksum is not a substitute for validating fields,
both excursions and the byte/run/address/index binding.

Use actual file sizes for per-piece reclaimable bytes and temporary removal.
Drive a named watch notification after changing valid proof into parsed
invalid metadata and verify that the old proof is no longer returned.
Publication must refuse invalid-present, invalid run/index and wrong-byte
records. Test zero-size nested boxes, an undersized top-level extended box,
malformed initialization descendants, track/media/movie flags, edit entry
rate and media time, optional fragment base and description fields, empty
or contradictory fragment flags, missing/malformed fragment header, missing
run and invalid default sample description. These declaration cases use
synthetic fixed bytes, so each altered input has a matching valid control.

Inject refusal of the served-media rename when the store tries an ordinary
replacement of a previously proved piece. The earlier media is still on
disk; an adoption must see its matching proof or a present-invalid marker,
never treat it as legacy absence. This test is red on round two's original
implementation, at the retained-proof assertion, after publication returns
null and the old media bytes are read unchanged.

### Replacement lifecycle mutation verification (AC2)

In the same guarded targeted command, select the replacement-failure and
publication-watch cases. Scope is SegmentStore publication, its range cache,
held media and metadata accounting, and named directory-watch notifications;
no new source, encoder, or viewer path. Use real closed synthetic fMP4 media
and a temporary directory, independently measuring media and sidecar bytes.
Before attempting replacement prime the watched store's range and held
readings from a previously proved piece. On a served rename refusal distinguish
ordinary replacement (unchanged matching proof) from exceptional replacement
(new evidence may remain present-invalid on the old bytes). Vary the actual
replacement bytes and valid evidence binding independently. On a successful
rename followed by an injected proof-removal refusal, read the new bytes and
old durable proof, and require invalid-present ranges immediately, including
before any watch callback; held totals, per-piece reclaimable bytes, media
peak, and revision reflect the actual media and proof. Dispatch the named
media and proof watch notifications explicitly, require neither synchronous
publication nor a later publication/announce from that failed operation, and
check the same accounting. Seed the watched store as an adopter so it has not
already published in this process. Positive controls check one successful
store-owned publication (no duplicate on rename notification) and one
self-named muxer closure (watch announces it). This is an AC2 integration
check with only filesystem failure/notification injection. No sleep, real
network, real torrent, or new field source; full exit remains CI `npm test`.

### Round-three test plan (AC2)

High-risk strict declarations and aggregate preflight cover
`presentation-segment.js`, `mp4-boxes.js`, `fmp4.js`, `EncodeRuns.js`; high-risk
availability, disk accounting and serving cover `SegmentStore.js`,
`SegmentServing.js` and the existing encode/readiness wiring. Use the existing
copy-piece-boundary-proof test file: independent declared MP4 bytes for unit
checks and synthetic packet-fed real FFmpeg, real store and actual serving
interface for integration checks. Torrent access, networking, unrelated
ordinary format hardening, viewer UI and release tooling are out of scope.
AC3 field check remains separate and unchanged.

* Vary stsd count, actual entry bounds, full-box version/flags, missing
  declaration and default/selected description indices; valid default and
  explicit index controls. Vary empty, real and later edits; accept only
  affine mapping. Two fragments with compensated composition preserve the
  same payload and presentation but duplicate/overlap/backward decode time;
  contiguous and separated decode runs remain valid.
* Default-width 50000-count run with only a few payload bytes and aggregate
  overlapping/repeated runs must fail without a tolerant range walk; measure
  the existing format range port and bounded sample byte slicing rather than
  allocating adversarial data. Adjacent disjoint defaults remain valid.
  Close path and proof-bearing reread exercise actual owners.
* Publish through the store; compare clean media captured at publication,
  served file stream and header/retained output against ordinary same-byte
  control, with physical bytes and transfer forecast separately measured.
  Remove/corrupt proof, simulate named watch, repeat after fresh adoption,
  retain an intact pair on rename failure, and refuse a mismatched pair.
  Same-byte ordinary replacement with failed proof cleanup cannot look like
  verified media, and neither queries, waiters, events nor actual serving
  may report ready. Reclaim unavailable media via physical inventory.
  Ordinary replacement, ordinary never-required and self-named success
  remain controls. Cancel a pending waiter explicitly, not by sleeping.

Run the static guard and exact pinned-binary targeted command above; new red
cases are marked todo AC2 and must fail at the named behavior, while controls
are green. Use bounded test/process timeouts and synthetic fixtures, no real
torrent, external network or viewer. Full pass/fail remains CI `npm test`.

### Mux-trace oracle compatibility (AC2)

The full required CI run 52535379580 reported zero trace records against
124 admitted packets. FFmpeg 6.0 and 6.1.1 log post-monotonic-repair mux
timestamps as `type:video`, `pkt_pts` and `pkt_dts`. FFmpeg 7.0 and 8.0.1
use `pts` and `dts` and identify the video copy output in the log prefix
(`vost#0:0/copy`). Both traces are emitted after fixing the DTS and before
writing the packet (FFmpeg tag sources: n6.0 `fftools/ffmpeg_mux.c` lines
114–145; n8.0.1 same file lines 130–135, 181–205, and
`fftools/ffmpeg_mux_init.c` lines 378–413 and 1269–1281).
Check both syntaxes with signed, exact integer fixture values, rejecting
audio, demux and encoder events. The real mux check retains every existing
assertion, including exact trace cardinality, per-sample presentation and
duration comparisons and the measured anchors. Same guarded targeted
command; the full required CI runs with its installed binary.

### Round-three recovery and read-race coverage (AC2)

Restore each missing member of a formerly valid marked pair through an
explicit file watch event; check a registered waiter, exact published event
count, current readiness and the repeated proof notice. Intercept only the
async filesystem read, hold its already-read original bytes, replace the
same canonical path by ordinary media, and release the captured read: it
must return null, while a new read returns the replacement. Exercise the
ordinary current piece with a malformed proof-bearing following piece
through the actual run callback and separately the raw rewrite entry,
tracking strict and tolerant port calls and sample slicing. Existing
fragment-read-parts assertions are unchanged; its store fake supplies the
available name and whole read ports. The synthetic packet input fixture
supplies withdrawal and unbounded packet-road ports for real reconciliation.

Guard and bounded targeted tests as above plus
`test/no-torrent/fragment-read-parts.test.js`; red evidence is supplied
by removal of the corresponding changed implementation guard in the
independent mutation pass. Full exit remains CI `npm test`.

### Round-three mutation refinements

Independently vary an invalid default with a valid explicit override,
the mdat-relative offset independently of aggregate payload size, zero
constant and variable fields, expected sample cardinality before slicing,
and raw-current/following strict rewrite selection. Observe valid exceptional
publication's range port (no separate permissive walk). Use a separately
sealed record bound to identical media but a different producer identity;
the in-file record marker must still reject it. Vary proof removal before
any watch at both bulk and path queries; remove a media file at the atomic
rename boundary to exercise refusal to announce. Prime and retire stored
range authority, compare whole-read bytes with clean bytes and observe the
original bytes going into active/retained/header format ports; verify
ordinary-to-ordinary replacement while the asynchronous read holds its
old bytes. An explicit announce cannot satisfy a waiter while invalid.
Check authoritative-path refusal before whole-read preparation with
physically present bytes. This keeps the fixture and all actual serving
checks aligned with the same readiness authority.

### Readiness recovery event ordering (AC2)

The round-three recovery test exposes two additional event-order cases.
With a waiter registered on missing required proof, restore the exact record;
query the path before dispatching its named kernel notice. The query may
observe readiness but the pending waiter must settle true, and the recovered
pair must emit exactly one publication by the time the notice is handled.
A second named event about unchanged restored media must not duplicate
that publication. Use the actual store, fake kernel notifications, and
cancel pending waits explicitly. Both cases fail against round-three base
at the readiness contract (a remaining waiter count of one, and duplicate
identical publication events respectively). Run the same guarded targeted
command with `--test-name-pattern 'querying restored proof|repeated media watch'`;
full CI remains `npm test`.

The recovery transition also has a first-publication case (no prior reading):
observe the actual publication listener reading the exact handed media ranges
and available path, once before an unchanged named notice. An ordinary
self-named arrival with a real waiter checks the path and one event without
another directory listing, including repeated named notices and an irrelevant
event before the first reading. For each of bulk proof-stamp reconciliation
and an unnamed watch, use two distinct actually published admitted proofs.
Invalidate both, register independent real waiters, restore both on disk and
trigger reconciliation. Every synchronous publication listener must see both
ready numbers, with no nested notification; both waits resolve true, and
later unchanged named notices emit no more events. The targeted guarded test
command selects `first explicit publication|ordinary watched arrival|reconciles both restored proof pairs`.
A corrupted, still-invalid proof must not wake the registered waiter; the
restoring query itself must wake it before the later named notice. Cover the
same-millisecond pre-watch directory reading followed by a named arrival and
then an unnamed arrival, comparing notifications to the existing ready numbers.
The synchronous listener may also retire the whole output during either batch;
no second queued notification may escape, and an unwatched query must report
the now-empty output rather than the discarded snapshot. Check self-named
queries before notices and store-owned unknown numbers without an extra scan.

### Round-four review correction test plan (AC2)

**Scope and risk.** High risk: SegmentStore point/bulk reconciliation,
revision, actual bytes, available-path transition, waiter and notification
ownership; fmp4's durable storage identity, strict original-byte isolation
and the proof record binding. The pre-existing no-torrent fixture for
argument-limit-sized held inventories must model physical and available
entries consistently. Test actual filesystem material with fake watcher
notifications, and real format and proof ports. Neighbouring viewer,
torrent-client startup, transport and encoding policy are unchanged; their
previous coverage remains. AC3's real-torrent field acceptance is only on HA.

**Levels and exact commands.** Run the static guard first:

    node scripts/check-tests-start-no-torrent.mjs
    FFMPEG_BIN=$HOME/Work/torrent-tv/proxy/node_modules/ffmpeg-static/ffmpeg FFPROBE_BIN=$HOME/Work/torrent-tv/proxy-ttv-604/node_modules/@ffprobe-installer/darwin-arm64/ffprobe timeout 180 node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/copy-piece-boundary-proof.test.js test/no-torrent/growing-lists-not-spread.test.js test/no-torrent/shared-test-helpers-guard.test.js

The integration tests use actual SegmentStore and format implementations.
Independent filesystem stats and the exact original bytes are the oracles.
The large inventory regression retains its in-memory fixture and original
assertions, including beyond-call-argument-limit scenarios.

**Cases.** For a store-named pair with media withdrawn and proof retained,
register a waiter, restore marked media without a notice, query the point
or bulk authority first, then check bytes, revision, served bytes, waiter
and exactly one event even after repeated notices. Unknown store-named
numbers must not be probed. For a known ordinary fMP4 piece, introduce a
malformed or mismatched present proof before notice; independently exercise
proven numbers, sizes, revision and byte stats as first observers, and
compare all remaining consumers with point readiness, without body reads,
hashing or listings. Unchanged ordinary fMP4 and watched MPEG-TS remain
ready; proof-incapable format incurs no query stats, and ordinary fMP4
requires no body read or directory listing. Raw fMP4 sample payload ending
in the old exact 56-byte signature remains ordinary, including adoption
and whole read. A legal terminal size-zero mdat accepts real admitted
proof, whose durable storage identity cannot itself be a valid raw BMFF
first header; unwrapping restores the exact bytes and sample offsets.
Private identity bytes appearing inside actual media are ordinary payload;
truncated recognized private identity is unavailable even without a proof.
Existing missing, mismatched, same-byte replacement and serving controls
remain unchanged.

**Rules and exit.** Mark failing AC2 regressions todo until implementation;
each must fail specifically at readiness, accounting, no-I/O or durable
identity (not at setup). No sleeps, real torrent, external network or
viewer. Bound processes and waits; cancel pending waits in finally.
Full required CI exit remains npm test; no new AC3 local field check.
