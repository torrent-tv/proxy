# #603 — native subtitle publication provenance adapter

Planning base: reviewed #603 range-attribution chain `652ee70b`, clock-index
released main `0c1c924e`. Source reference: immutable #601 proxy/contract
`541a1b7472aa59d498bfe10da9a4c15058a28045`, archived
`field-subtitle-provenance-plan.md` and actual implementation of
`contract/actual-trace.js` and `contract/replica.js`. This is a source-exact
private design, not an accepted new public contract version. The review
found the installation record bound may exceed the current 1900-byte
validator and a separate contract changeset is needed; re-read the final
immutable implementation and validate official published tar/lock/hash
before activating a public adapter. Do not hardcode the tentative record
bound or guessed 0.20.0. No producer or contract modifications here.

## Exact authority and smallest consumer change

The new producer's native publication event has proxy envelope incarnation,
native material UUID, track, cueRevision, cueCount, bounded unique
[row,cell-HLC] records and explicit truncation. Browser installed observation
may carry changedCues, records [material,row,cell-HLC], unlinkedCues and
truncation; the legacy cueCount is successful additions, not total changes.
Proxy scoped published observation may add material, with existing track,
cueRevision and count. The released schema, not a local regex or guessed
limit, validates these. No raw subtitle text, hash, local selection number,
same row count, time proximity or latest publication means authority.

The shared contract reconstructActualTrace returns publications and
subtitleLinks, resolving only undisputed exact locator, unique publication
identity [incarnation,material,track,cueRevision] and same track. It also
checks scoped published observation against same-owner publication,
publication sequence before scoped observation and exact cue count.
Its overall complete flag includes unrelated stream closure and other
replay checks: do not treat complete=false as negation of a separately
valid exact locator link or complete=true as a complete installation claim.
Its reasons are aggregate; local adapter must attach exact install and
publication locators and local reason from the exact per-entry proof.

1. Intake/inventory: add a named final verified subtitle-provenance
capability in intake.js, retaining readiness and dedicated clock support
through all existing helpers (including standard, selected audit,
all-cuts/indexed admission/checkpoint). Explicitly reject subtitle-
publication and newly widened subtitle-observation fields on all earlier
versions, including 0.19.0, even when the bundled validator is a superset.
Reject inherited selection semantic variant on historical manifests if it
is introduced as a new producer meaning under the final schema; preserve
old valid arbitrary reason values if the historical decoder allowed them
(do not retroactively narrow old schema). Keep owner role/byte/fragment
and existing strict clock checks. Return [] from inventory.recordRows for
native subtitle-publication only on capability-enabled contract: supporting
unscoped evidence, not a new operation row. Map scoped published/installed
to existing SubDelivery; inherited choice is state evidence, not a new
A14 selection operation. Existing genuinely changed choice still maps A14.

2. Exact proof projection, shared reducer adapter (new narrow private helper
or operations.js helper). In each batch view use only that view's canonical
admitted entries; global/retrospective may use complete supplied canonical
membership, prospective only admitted native prefix at selected marker.
Call shared reconstructActualTrace once for subtitle evidence per operation
projection, not once per cue. Prefer the narrow exact projection of all
admitted subtitle-publication and subtitle-observation plus needed native
action/input/identity declarations and owner interruptions; verify against
full replay subtitleLinks/publications on small tapes (including duplicate
conflicts and missing slots). Do not reconstruct a filtered stream's
overall verdict from this helper; original full input boundary diagnostics
remain. If projection changes the exact shared link set, use full replay
for that view until exact optimization established. Respect existing query
budget and count candidate/locator visits; no cap inflation. Every publication
claim from every admitted owner matters even if it is unscoped or for an
unrelated action; filtering first by selected page would remove conflicting
authority. Use returned exact links by browser owner+sequence (browser
incarnation=page) and original occurrence, map both endpoints to original
fragment/source locators. A shared record with no action claim remains
unscoped; never fabricate job owner, request or output identity.

In operations.observationAnalysis (existing unconditional installed
unresolved branch ~683), check current action/page/revision/consumer/seek
and selected track and exact preceding choice, not proxy selection alias.
For each install, retain exact resolved subset and unresolved counts.
Complete installation only if the actual changed count is entirely linked,
no unlinked/truncated install, every locator resolves uniquely and the
current selected state agrees. Explicit partial producer publication can
still prove a listed exact record; its absent remainder stays unknown
and must not certify whole publication completion. Old installed with no
locator remains unresolved under old and new adapter. Unresolved local
installation remains observed local effect; never turn it into zero work
or suppress it. Include exact publication and install source locators as
provenance on SubDelivery (existing check.evidence mechanism), preserve
local state/count; set partial/unknown for proof not fully resolved.
A scoped proxy published observation gets its own unique exact owner/
material/track/revision/count/preceding-sequence check and original
publication locator only when its independent scoped request has admitted
watermark. A shared walk publication can prove installed content without
a scoped publication witness; it cannot claim current packet read/request
or new production work. Wrong material, count, track, ambiguous owner,
duplicate slot or revision stays unknown/missing; do not attach the
latest unrelated publication. Explicit inherited selection is a read of
local state at gate, exact current selection/file/track; use it for
activation of C3/SubPackets/SubCues/SubDelivery/SubVeto, not as evidence
that a new A14 operation or work occurred. Off may exclude only on exact
current explicit choice; wrong file/unavailable remain undecided or
required by independent setup, not falsely off.

3. Evidence admission and physical/report boundary: unscoped publication
rows are available only via existing independently authorized native
remote prefix (clock/receipt), never fetched merely because a browser
locator refers to them. Keep request watermark for scoped proxy
subtitle-observation. Exact material locator proves value lineage, not
clock alignment or a remote prefix/stream closure. If a valid publication
becomes admitted after an installed marker, earlier prospective output
is unknown; later cut can resolve earlier local installation, with no
rewriting earlier cut. Do not infer publication-before-terminal from
observedAt on unrelated clocks; no future work back edge. Retrospective
link identifies prior exact publication only; reuse/reselection/historical
publication is inherited content evidence, not new service, cached
opening or retained source proof. No need to invent physical jobs or
cross-owner durations. Existing physical.observedServices continues to
measure scoped actual read only. If representing exact linked endpoints
in physical-graph, use native non-work evidence nodes and exact provenance
edge, retaining native owner/scope and unknown numeric bounds, do not
manufacture dependency between jobs or mark critical-path duration.
Minimum adapter may retain the exact linkage in operation evidence/explicit
proof result alone; coverage must distinguish complete local lineage from
full graph integration. Existing coverage requires independently accepted
cross-job dependency for full integration; do not loosen it or mark
calculation/measurement full from a locator. No new inventory rows or
forecast/service models.

4. Chunk/checkpoint: use same projection in standard, selected and all-cuts
operation code; final/retrospective membership follows existing exact
semantics. Existing chunk-dependencies.js invalidates physical and
operation tokens for every non-inert admitted addition/removal and owner
order changes for operation; new native publication and changed installation
are non-inert. Ensure any proof cache uses exact membership/replacement,
selected scope and marker semantics, including later disputed publication,
not global source union or future row. Do not mark new event cutOnly.
Replay unchanged committed chunks only through existing source+analyzer
digest validation; no compatibility override or reshaping historical
checkpoints. Supporting publication event contributes native locators and
input counts; new browser installation remains evidence-change cut through
existing observation classification; unscoped remote event does not invent
a browser marker.

## Independent protected cases

Use source-exact fixture builder consistent with the final immutable
shared validator; contract oracle comparison for exact released link
output, both appropriate small full and projected input sets.
- Legacy manifest(s) 0.18.1/0.19.0 reject new event and each widened field
  presence independently (including null/empty); old valid installation
  stays unresolved, identical output of old tests. New verified manifest
  accepts dedicated clock quartet, readiness, bounded native publication
  and installed fields; malformed HLC/material/row/count/duplicates,
  inconsistent truncation, wrong producer and oversize fail shared decoder.
  Do not pin tentative release/bounds before registry verification.
- Exact publication/installed locator across two owners and two versions
  of same row, exact same track, native scope, explicit current selection:
  shared oracle resolves exact older or newer stamp, not most recent
  publication or count/selection/timestamp. Original publication and
  browser install locators on SubDelivery, no invented service or
  physical work. Native shared publication without scoped request has
  no fabricated action; exact scoped publication binds same owner/revision/
  track/count with native predecessor sequence and own watermark.
- Wrong track, material, stamp, consumer, seek/revision; scoped published
  wrong count, duplicate publication identity, duplicate conflicting
  owner slot, competing claims across otherwise unrelated owners;
  identical repeated copies dedup. All unknown or explicit unresolved
  without accidental full coverage; preserve exact valid subset with
  unlinked/truncated install or publication; removal-only unknown.
- Current inherited selected/off at seek confirms local state without
  new A14 operation or physical work, stale file/track/consumer/revision
  cannot change activation or veto; changed choice separately recorded.
  Reinstalled historical stamp may resolve lineage but not new
  publication/service or retained source. Browser no install after
  publication is not inferred success (R3 frame5 shape).
- Prospective cuts before install, after install before eligible remote
  receipt, after exact receipt, after conflicting/retracted locator:
  only admissible prefix evidence, no backward change; exact watermark
  needed for scoped published response, locator alone cannot extend
  native prefix. Input partial/loss remains global incomplete. Exact
  candidate resolver tests for equal native replay output in standard,
  selected audit and all-cuts resume, original fragment locators and
  deterministic invalidation when one publication changes; old checkpoint
  mismatched analyzer rejected. No broad replay loop or actual field run.

## Source overlay and release coordination

Before official release, keep protected source-exact tests and candidate
adapter private. A test-only isolated worktree may overlay only immutable
`contract/actual-trace.js` and any required exact source sibling(s) from
the final #601 commit; verify git blob/SHA and record untracked/staged
status, never commit this borrowed overlay into #603 or use a file:
dependency/alternate registry. Existing package lock unchanged. Protect
test/helper changes separately; source-only validator/replay fixture
may run against overlay under project no-torrent/refusal/CPU guards
after coordinator permission. Public test of manifest capability must
wait for confirmed version and verified official tar, source tag and
SHA-256/SHA-512/lock integrity; no guessed version accepted in released
runtime. Rebase/fold exact #603 reviewed net onto official #601 main
preserving producer/contract changes, include package/contract pin test
only if actual released dependency mechanism requires it, and verify
same shipped contract bytes. Current review may change locator bound
and final contract changeset; source and tests are rechecked against
the final immutable head. No production/HA/browser/push by planning.
No retention/clock/window/forecast producer edits or assertion of AC5
completion; existing R2/R3 field unknowns stay facts.

## Immutable versioned producer source update

The versioned #601 source is now `ddab32d65c9a36453661d3356baad9aed21890ba`
(origin/main, proxy 2.123.8 and contract source 0.20.0). Relative to the
initial implementation reference, actual-trace.js changes the installation
locator bound from 16 to 3; publication bound remains 32. The released
schema constants and native validator, not local literals, are authoritative.
The first-frame-trace intake already includes the #601 historical guard:
all currently supported adapters reject subtitle-publication and any
subtitle-observation material or browser changedCues/records/unlinkedCues/
truncated fields. The new adapter should open exactly this guard for
the newly verified contract capability, preserve it for every historical
adapter, and preserve dedicated clock/readiness capability with the new
dictionary. The initial checker guard tests are already on main; extend,
do not replace or weaken them. Historical reason strings stay valid where
their historical schema allowed them. Native published/installed fields
and exact replay links otherwise match the reference implementation.
Immutable versioned source is not registry artifact verification: public
acceptance remains gated on official tarball, tag/hash/lock evidence.
The integration checkpoint retains both reviewed range changesets and
all prior protected TODO markers; later atomic fold may consolidate
changesets only with coordinator approval.

## Private implementation checkpoint on immutable versioned source

The shared replay is called once per operation projection with all admitted subtitle publication/observation slots, all assertions at those slots, and each relevant owner's first native slot (the replay uses that slot's producer role). The shared reducer's `publications` and `subtitleLinks` are independent of aggregate missing-action/closure reasons; the checker uses only these exact outputs, preserving original source locators, and independently requires current local file declaration, native consumer/revision/seek and preceding selection. No lookup widens the admitted remote prefix or a request watermark. Candidate materialization, cue locator visits and admitted links are charged to the existing binding allowance; the two linear slot-selection passes are bounded by the existing admitted record cap. Distinct native publication/installation occurrences retain their own proof; matching listed records may provide an exact subset, but unresolved changed cues or an incomplete scoped publication cannot certify completion. Supporting evidence adds no physical service or bounds. The inherited selection is used as current branch state, not mapped to A14. Standard, selected audit, all-cut prospective and final operation projections derive the same private capability from the public adapter registry, whose subtitle pin remains empty at this checkpoint.

The local bundled `ddab32d6` source hashes are SHA-256 `d428552620995d3fa7c45ffea84bd20ba779059cd914e647c864d8cc994d1513` (`contract/actual-trace.js`), `52cadebe84e57beef99bf6c8241dc5d4649e52cce3be14592c2a808bb2b07e04` (`contract/envelope.js`), and `c587103e1992e231578551c8217e95be77e60d4b433b4d01a30a76eab8d05a99` (`contract/replica.js`). There is no contract-source delta from that commit. The guarded focused run passed 14 of 15: the three private source-exact cases, historical strictness and ten earlier subtitle/clock controls passed; the public `0.20.0` manifest test intentionally remains red at intake while the official artifact gate is pending. No public acceptance or resume result is claimed for that version. Shared-helper/refusal checks passed 14/14; static no-torrent guard and pinned Biome lint passed. No source overlay, producer change, fresh capture, or AC5 completion.

## Official acceptance and disputed-selection verification

The independently verified official `@torrent-tv/contract` 0.20.0 tarball is 166,892 bytes, SHA-256 `6f8a28ade5aa24a1d9177f38752f676fc3b36443f1a5452f65952326c0aacbec`, SHA-512 integrity `sha512-zdsQNtek28JX7+ExcFVSACvClltmKpEjue1mxMpW9iUS9OQvWBf0biZ/pFRguctPdU47wLzdSNJk0OiYBI82VA==`. The release tag `contract-v0.20.0` resolves to `ddab32d65c9a36453661d3356baad9aed21890ba`; the verified bundled source hashes match the checkpoint above. The only new accepted literal is `0.20.0`, retaining dedicated clock and readiness capability. Earlier wire dictionaries and unsupported neighbors remain strict.

A disputed current selection now resets the prior local selection rather than silently accepting the earlier chosen/off state. Canonical capture intake still removes disputed slots; the checker separately indexes actual selection contenders at the visible conflicting-duplicate source slot for local selection retraction only. It never admits a fabricated canonical choice, work, remote prefix or physical node. Wrong-action/revision/consumer/seek contenders cannot invalidate a current scope, and a later conflict is unavailable before its actual publication. All-cut operation dependency identity includes the exact visible disputed-choice assertions, even when physical membership does not change; earlier committed cuts are unchanged.

The final guarded focused run on the official bundled source passed 18/18 with zero failed, skipped or TODO: all three disputed-selection controls, all five subtitle-publication controls (including public standard, selected audit, uninterrupted and one-marker resumed all-cuts), and ten prior historical/clock/subtitle controls. The exact 0.20.0 positive gate and unsupported 0.20.1 adjacent-version rejection passed. Shared-helper/refusal checks passed 14/14; static no-torrent, Node syntax, pinned Biome lint and protected-file parity passed. These offline fixtures do not establish fresh capture completeness; AC5 remains open.
