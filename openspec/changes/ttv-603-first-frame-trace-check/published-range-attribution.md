# Published source-range attribution (producer correction; #603)

Base: released proxy 2.123.6, contract 0.19.0, commit
`311c2729bd2a3c23faddcff8447e041f364627ce`. This is a separate producer
worktree from the clock-index checker correction. No scheduler, forecasting,
readiness, selection, transport, or subtitle-provenance behavior changes.
Coordinate shared files with #601 and #265 before implementation/folding.
The acceptance here is truthful evidence of *published* work, not removal
of all loss records or closing the field acceptance.

## Field anchor and scope

R3 contains 22 explicit capture-gap records (18 worker, four proxy), R2
contains 20 with the same pattern (16 worker, four proxy). The loss owner
is the source-resource alias, not a third native incarnation; it is not
evidence of a missing log file or a dropped native sequence. Proxy losses
1218, 1256, 1392, 1544 appear at one file/map revision, after successful
P4.1 segment range reads and before successive P4 partial queues of 5–8
windows. This is consistent with the false-gap branch below, but the
record does not contain the segment ID or call site: do not claim all four
were proven to come from it. 15 worker losses follow file/envelope work
links consistent with undefined sidecars; three follow reattachment-shaped
starts. Exact scoped worker ranges do exist intermittently (12 for frame 1
revision 2 and five for frame 4); the transport is not universally dropping
the sidecar. No historical evidence is to be rewritten.

## Stage A — exact active, actually published geometry

`services/torrent/PlaybackProjection.js:demandRangesOf` (587–604) currently
iterates demanded, not ready segments intersecting an individual viewer's
premerge purpose. A future unresolved segment has rawRanges=null, and is
incorrectly called a capture gap even though no bytes for it were in the
current publication. The actual projection only activates segments with
known scheduler ranges (#activate, 724–742), and #track (661) explicitly
distinguishes unresolved ones. `windows()` computes union of active
placed entries and returns the exact current immutable array (540–567);
the existing identity/dirty/raiseAgain guard is essential.
`PlaybackResolution` sets raw reader ranges with joined scheduler ranges
and publishes a prefix before reading lower-priority ranges; `DownloadMaps
.workingOut` (134–143) asks for sidecar evidence at that exact prefix.

Modify only the observational inclusion in demandRangesOf: use demanded,
not-ready, active segments with at least one entry actually placed in
the current published projection, still intersecting the viewer's own
premerge map. An active segment whose bytes are shared with a winning
higher band still contributes; do not require entry.placed === segment.told.
Unresolved/unreadable/empty nonpublished segments have no byte claim and
must not cause loss. However an active published segment with missing,
empty, invalid or out-of-file raw geometry is incomplete; retain the
existing loss and any independently valid ranges. The raw bytes must be
the original inclusive reader tuples, never scheduler gap joins, clipped
approximations or inferred missing bytes. Keep exact half-open conversion,
union, bounds/capacity and missing-output/current-snapshot checks. An
unavailable snapshot is undefined, never invented as an observed empty
list. No new reader call, no windows() call to make evidence current, no
projection mutation, no change to physical priority/deadline/standing
windows or partial publication cadence.

Protected tests in existing shared-source-work-causality.test.js and
playback-projection.test.js (fake register, plain geometry):
- Higher-priority resolved segment joined [0,11] / raw [0,5],[10,11],
  lower-priority demanded unresolved future segment, partial windows.
  Exact purpose ranges [0,6),[10,12), no lost sample; compare physical
  windows and object identity before/after, no reader/resolver calls.
  Resolve later with a disjoint raw interval: next snapshot alone adds it,
  old snapshot rejected. Verify worker demand-add envelope exact job+owner,
  no demand or W8 links to the scheduler-only joined gap.
- Demanded unresolved only, unreadable with no entries, empty resolved
  geometry, ready segment and out-of-purpose segment: known current empty
  published claim produces []; future bytes never appear at this cut.
- Same active published joined range without rawRanges, empty rawRanges
  despite nonempty entries, and invalid raw endpoint each retain genuine
  capture-gap (valid neighboring ranges still present if provable); stale
  windows, dirty/raiseAgain, missing output and capacity remain fail-closed.
- Shared active entry placed in different winning band: both only their
  original exact purposes, no winning-band owner substitution. Compare
  scheduler windows/deadlines/standing and existing work links on trace
  enabled/disabled fixtures; no new work or reads.

## Stage B — exact sidecar for the same publication, never silence

`DownloadMaps` resets projectionWindows/mapDemands at playback revision
start (79–84), retains still-wanted physical windows while resolution
runs, refreshes the sidecar at prefix/final and observePurposes, and posts
normal or observation-only messages through the same queue (418–450,
490–530). `download-work.js:123–133` correctly distinguishes omitted
purposes (gap plus retract prior claims) from [] (observed withdrawal).
`source-add-jobs.js:216` writes actual gap; worker
`observeDownloadWork.begin:52` marks missed/paused reattachment. Do not
change these semantics or erase past missed intervals.

B1: bind evidence to exact current source lifetime/file, projection
array/revision, purpose identity set and native snapshot where present.
In DownloadMaps, resolve afresh only through the existing synchronous
observational port; invalidate on source replacement/retire, changed
publication snapshot, purpose/action/seek change or dirty projection.
Retained physical windows during an unresolved new revision are not proof
of the new purpose; keep undefined if the retained geometry cannot be
certified to that exact current purpose. Capture sidecar with the actual
queued physical publication; historical earlier queued map can carry only
its own sidecar, never the latest fields. Observation-only messages must
recheck exact snapshot/purpose generation, not merely JSON equality of
ranges (including undefined); reject an A→B→A race, no reapplying scheduler.
Distinguish verified empty (all published projected ranges withdrawn or
none, and no unresolved *published* purpose) from unavailable or
unobserved. If exact subset plus explicit gap is already an accepted
publication preserve that valid subset with gap, not falsely complete.
Keep independent genuine metadata reader register windows separate.
No changes to actual map comparison, sequence, packing, physical post
order or physical acknowledgement. A current trace context does not
prove all other map-purpose contexts.

B2: native source route. PreparationReads.publishNative:68–78 takes a
snapshot of viewers on the selected source/file with no outputs, calls
NativeSourceMap, then publishes only merged native zones.
NativeSourceMap constructs each viewer's premerge map then reads already
merged runs (original async mapped-range call at 15–17, packet inputFor
at 45–46). Exact inclusive returned ranges exist before packing; no new
read is warranted. DownloadMaps.#emit:456–460 currently reports native
gap once per source alias, because attribution is unavailable.

Do not force these viewers through existing encoded-purpose path:
utils/wait-trace.js:#mapPurpose requires output matching via #matchesJob;
native viewers deliberately have no output. Smallest viable native
extension, only if independent protected tests establish feasibility:
an internal explicit native-purpose branch using the current source
entry and exact present viewer instance, selected file, no output,
consumer + adopted seek, and matching admitted page/action/revision
demand(s). The existing source selection ownership is witnessed by
Viewers.reportSource; actual trace scope and isDemandCurrent also check
viewer/source/file/adopted seek. No synthetic output ID or attachment to
an unrelated context. The branch must reject zero/ambiguous action
bindings rather than returning an unbound purpose job; retain opaque
producer job/owner and actual dependency records. No schema change
needed for existing source/file/job/owner/ranges/dependency facts.

Use optional observational snapshot output from the existing native map
calculation (retain existing zones return/physical behavior for callers).
For one exact current viewer, each published native run's already-read
raw input ranges can belong to that viewer if the complete run is covered
by its premerge map. Multiple viewers: attribute a run only to an exact
viewer with independent full-run coverage; never infer ownership from
winning priority at start or shared link speed. Conservative first
implementation may leave all multi-viewer merged cases unavailable
rather than invent a split. Do not reread per-viewer input or recalculate
scheduler maps. Capture binding and premerge map at converter entry,
revalidate after the async read and at posting the matching native zones;
if the current viewer/seek/file/action, source lifetime, or snapshot
changed, publish physical zones exactly as before but omit unsupported
sidecar and retain the genuine loss. On verified native empty withdrawal,
remove prior native purposes; preserve unrelated current encoded purpose
claims. Combine exact native and encoded sidecars only for the same
source/file publication; preserve independent missing status and the
existing aggregate bounded range budget. Avoid claiming [] when any
published native bytes lack attribution.

If the current admitted native context cannot be bound with existing
source/file/consumer/seek and dependency schema, or exact queue pairing
requires scheduler/contract redesign, STOP B2 and report the concrete
missing field/path; ship A independently, and B1 only if independently
proven. Do not relax #matchesJob in generic work or use a fabricated
output, update producer contract, or reinterpret checker acceptance.
B2 may be a follow-up protected gate, not required to claim A complete.

Protected B tests (DownloadMaps, PreparationReads, NativeSourceMap,
shared-source-work-causality; fake viewers, fake read ports, fake worker):
- Single native selected viewer, current native direct context with
  exact consumer/seek/page/action/revision, packet and async original
  paths: one existing read per run, same exact physical zones/deadlines,
  exact raw ranges and job/owner survive post and worker envelope; no gap
  on verified sample. Another viewer same file, wrong seek, wrong action,
  wrong file, stale session, encoded route or no admitted context cannot
  borrow that proof. No synthetic output identity.
- Two viewers partially overlap a merged run, tied winning priority or
  different lower priority: no inferred split, unavailable remains
  gap. Independently exact full-run attribution only if proven; separate
  unsourced runs stay unknown. Same physical result and read count.
- Hold fake original reader across seek/revision/source retirement,
  A→B→A purpose generation with identical raw ranges, or delayed queued
  physical and observation-only posts. No stale attribution survives;
  exact earlier queued physical map's own proof only, no extra physical
  posts or sequence/ack changes. Same geometry with genuinely changed
  purpose produces observation-only retraction/add, not map reapplication.
- Explicit [] withdraws worker precise prior ownership only when wholly
  proven empty; omitted sidecar retracts and emits loss. Native ambiguous
  plus encoded valid subset cannot be called complete. Capacity/invalid
  ranges are still declared; no stale claim after failed application,
  source retirement or supersession. Trace off retains existing behavior.
- TRACE_DEMAND detach/reattach with missed or paused observation retains
  real historical capture-gap, even if next exact current snapshot is
  known. Fresh proof is prospective only. Shared register metadata
  windows continue to produce genuine reader work independent of map
  attribution. Existing raw-owner W8 intersection test remains unchanged.

## Acceptance and boundaries

Separate independently reviewed protected tests and implementation commits,
then one final fold only when coordinator authorizes. Run focused no-torrent
fixtures under project CPU/refusal guard; broader pass/fail per coordinator.
No tests start real torrent, no HA action here. No clock-index/checker,
subtitle provenance, route policy, forecast or scheduler change. No
contract version change for A/B1 or existing-schema B2; any necessity for
a new contract is a stop and explicit decision. No raw private identifiers
or field logs in tests/spec. A fresh approved field capture will still
need native closure/eligible receipts, actual reattachment history and
retained/subtitle evidence; old R2/R3 gap records remain facts, and AC5
remains open.

## Stage A implementation verification

`PlaybackProjection.demandRangesOf` now considers only demanded, not-ready, active segments with at least one entry placed in the already-published projection and positive priority in the viewer's own premerge map. A shared entry remains eligible even when another band's priority won. The raw-range reader retains the original inclusive tuples, rejects missing, empty or malformed published geometry and invalid endpoints, and preserves independently valid ranges with an explicit gap. The existing current-array/dirty/raiseAgain, file bounds, union and capacity checks remain. No physical projection or worker observer code changes.

The independently protected plain-geometry and partial-worker-publication tests passed, including original `[0,6)` and `[10,12)` ownership, no worker envelope for the scheduler-only joined gap, future `[20,24)` only on the next exact snapshot, and current empty versus unavailable published geometry. Ten affected existing controls also passed (12/12 total): unchanged whole-pass windows, deadline/time-base and boundary behavior, unreadable/replaced-map handling, original premerge ownership, independent unavailable native selection and two reattachment checks. Shared-helper/torrent-refusal checks passed 14/14; static no-torrent guard and pinned Biome lint passed. Tests used the already installed dependency tree verified against the current lock (323 installed entries, no mismatched version/integrity/resolved fields, no missing nonoptional dependency). Stage B and fresh capture evidence remain separate; no historical capture gap is erased and AC5 remains open.

## Stage B1 implementation verification

`DownloadMaps` holds a fresh evidence identity for each purpose/projection refresh or reset, including file revision, lifetime epoch, exact projection array and current purpose/work. A distinct private physical-publication identity retains its captured sidecar and is marked applied only on the finite existing `appliedMs` receipt. Before an observation-only post, the queued evidence must still be the current identity on the same file and physical publication. The existing synchronous observational port must still certify that exact projection; a dirty, unresolved, reset or unapplied snapshot cannot certify positive raw demand. The unchanged scheduler shape comparison may reuse the applied receipt when the actual instructions are equivalent and a current independently resolved snapshot is available. Deduplication compares the actual current publication's posted sidecar; an obsolete A→B→A generation cannot regain authority through equal JSON. A failed sidecar post loses its deduplication claim, and the observation acknowledgement remains outside the physical queue. Existing declared gaps, valid subsets, explicit withdrawal, native uncertainty and independent metadata demand remain distinct.

The guarded `download-maps.test.js` run passed 48/48 (four protected and 44 directly affected existing controls). After retaining existing repeated gap observations and separating failed sidecar post from a known omitted sidecar, seven affected cases passed again. Tests verify exact A→B→A current-work publication, no positive claim after `appliedMs:null`, exact omitted/empty distinction, both older queued physical sidecars with preserved subset gap, no extra physical application, unchanged resolution counts, retry, and retirement behavior. The shared-helper/torrent-refusal run passed 14/14, the static no-torrent guard and pinned Biome lint passed. No worker, native-source attribution (B2), scheduler, producer contract or fresh capture changes; AC5 remains open.
