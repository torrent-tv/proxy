# B6.a.p native playlist retention — contract and checker seam (#603)

Planning base: actual official origin/main
`d82b55cdbb94e7f51f22b381075252d56de857ed`, proxy 2.124.0,
contract 0.22.0 (official artifact independently verified by the
coordinator). This is a source-exact rebase of plan 53b3e00f;
delivery-trace.js and delivery-trace-replay.js are byte-identical to
the previous 0.21.0 planning base. #265 adds the four observation-only
FORECAST_PREDICTION_EVENTS in actual-trace.js and the shared decoder;
neither the new forecast family nor native checkpoint authority
proves an actual current playlist retention. Held checker candidate
d6787bae repairs unrelated R5 causal evidence and adds the verified
0.22.0 adapter; PR245 CI/release remains separate. Protected pure
contract source tests can now be prepared on this immutable base
without public version activation; no competing contract merge or
public pin until the coordinator's release sequence and future
official artifact verification. No guessed next version.
Server source plan 08268db887eb175e4067babf2bf3e9aa076e790b
against server c562e986 (0.79.13) specifies exact native installed HLS
details proof; A2 separate existing grammar. B2 native sidecar work
may share later producer release only when compatible and independently
approved. This is docs-only, no live or actual replay.

Actual R5 rev3 B6.a.p dispatch945/body1019/parse1023; rev4
AudioList1691 separate same player/selection, terminal2088. No current
native playlist retention or adoption record. Required row is absent
because actual current separate audio independently activates it.
Same player/selection, buffer lifetime, URL/ordinal, prior parse or
successful playback alone is not retention. Do not repair old saved
trace by adding or relabeling historical evidence.

## 1. Minimal additive wire grammar

`contract/delivery-trace.js` closed B6.a.p registry currently allows
audio-playlist, loader-gate, body-validated, parse-playlist. Other
page-retained kinds are explicitly init/media semantics (initMode/
body/range proof); don't overload. Add single kind `playlist-retained`
only for browser B6.a.p, existing delivery-edge envelope and existing
scope (page/action/revision/consumer/seekId/generation), no new field.
Positive strict variant:
- producer=browser, incarnation=scope.page, row=B6.a.p,
  kind=playlist-retained, phase=end, outcome=success, reason=retained-page.
- op fresh identity for this current observation (not old parse op);
  exact nonoptional player, selection, item, stream=alt-audio.
  item is independently observed original exact accepted playlist load
  identity, not current track ordinal. Require predecessor exact
  native reference {owner,op,phase:end,sequence}, same browser owner,
  prior positive sequence. Existing validator strict identity/size
  and scope, ensure exact allowed field list for this new variant.
- No initMode, bytes, status, timestamps beyond ordinary envelope,
  startedAt/endedAt/dueAt, work/counter, new request/wire/attempt,
  segment/fragment/buffer or unrelated coordinates. Do not convey
  old request as new current request. Native parser's original
  request/attempt remain in referenced historical operation.
- Explicit observation of uncertainty (only actual active separate-
  audio decision, not silence): same row/kind, phase=observe,
  no outcome/positive predecessor, reason in narrow existing
  unavailable set missing-bound/missing-predecessor/missing-identity/
  unobserved (as actually measured); current full scope and exact
  player/selection/stream if known, omit unknown identity rather than
  fake item. Require actual player and alt-audio when known from
  current native owner; missing player cannot claim exact scope
  identity. No duration, bytes or result. No cached/held state from
  observe. Trace unavailable reason is separate from route no-track.
  If producer lacks actual adopted state entirely, do not manufacture
  unknown witness just to fill a row.

Schema validates structural reference, not truth of pointed row.
Add independent exact fixture tests of valid maximum identity size
against existing contract MAX_ACTUAL_TRACE_BYTES, wrong row/producer/
scope/owner/pointer phase or future/zero sequence, missing or wrong
coordinates, arbitrary positive reason, missing outcome, forbidden
numeric/extra fields, negative variant with fake predecessor/outcome.
Only this additive kind; other validators unchanged. No wire protocol
request or material schema change.

## 2. Native exact lineage and shared replay

Server owner binds exact parsed playlist details object (stats-bound
accepted body+parse) and independently observed selected native
audio stream controller installed Level.details association, not
audio-track-controller assignment or parsed-but-cached deferred
input. Current actual read confirms same live installed object in
same native owner, selected MediaPlaylist object/group and main
rendition lifetime; no reset/reload/replacement. Re-adoption of
a replacement must establish its own new accepted parse lineage.
Current active action scope captured at actual read, never
DeliveryTrace last-action fallback. Original parse remains old scope;
only new retention witness current. Read-only observer, opt-in,
dedup by current scope and actual native association. Server plan
specifies pinned hls.js 1.7.5 owner seams and real tests. No data fetch/
load/tick or playback intervention solely to prove this.

In `contract/delivery-trace-replay.js` add a narrow strict proof
resolver for the new kind using the existing canonical admitted
native owner slots and exact prior transfer/parse machinery.
Do not use the generic preceding retention exception (same page/
consumer or same selection alone). Inspect `preceding` (382), existing
`projectTransfer` (532), `projectItems` (903), `projectRows` (433),
historical acceptedMarker/body/parse lineage and witnessed receipts.
Positive only if:
- selected current actual active browser action/revision/consumer/
  seek/generation; retained row itself visible at cut, exact native
  owner and stream identity, owner's action history admissible; prior
  parse from same browser page/consumer/native player/selection/item/
  stream and earlier sequence. Older valid revision (or prior action
  only if exact same still-live owner and native adoption proves it,
  not same hash) may contribute one historical operation. No peer
  clock arithmetic.
- exact predecessor resolves unambiguous original B6.a.p
  parse-playlist/end/success, exact parser's previously accepted
  B6.a.p body-validated/end and original native audio-playlist
  dispatch/attempt identity, exact same historical scope/item/
  player/selection/stream. Use unchanged shared transfer authority
  incl actual request/wire, accepted body, earlier valid dispatch and
  native receipt/counter completeness where required by existing
  validator/replay. Don't relax old transfer requirements merely
  because the current native node is retained. If old parse pointer
  exists but prior transfer evidence is unverifiable, current
  retention is unknown; no missing bytes reconstructed. Preserve
  existing explicit implicit-native-receipt interpretation if
  supported by actual released #603 correction (re-read final
  main before implementation), not a new inference from URL/size.
- Check all present native lifecycle retirement/selection/change/
  invalidating events between prior parse and retention. Same
  player/selection/item alone not sufficient; producer's native
  current installed-details assertion is necessary and prior
  authority must be unique. Subsequent actual replacement invalidates
  prior retained association for later cuts, not an earlier cut.
  Exact current selection/rendition inventory retraction or known
  retired player/buffer/stream lifecycle forbids stale claim; no
  blanket prohibition of independent unrelated buffer changes.
  Do not infer native object equality from histories; affirmative
  typed current owner observation is indispensable. Conflicted
  reference/owner slot or ambiguous attempt denies proof. Negative
  observation does not add a predecessor or establish retention.
- Expose exact original prior parse/body/dispatch/receipt and current
  observation locators in proof result. `projectRows/statusOf`
  distinguish verified held from unavailable observe, unlike current
  generic held kinds treating observe as held. Existing historical
  operation remains historical and measured only if independently
  proven. Current one retained occurrence is held/cached state with
  unknown remaining work/time, never a new transfer, zero bytes,
  parser operation, service/rate or new physical resource/job.
  `isAttemptEdge` currently loader minus parse/page-retained:
  explicitly exclude playlist-retained so it cannot create attempted
  transfer, count bytes or become an attempt denominator.
  `projectItems` should only include typed exact current retained
  playlist as separate held lineage; leave old actual transfer item/
  bytes separately, no remainingBytes=0 solely from reuse, no fake
  init/media membership or parser dispatch. Do not route through
  init-mode helper. `projectIntervals` no measured bracket for
  retention. Unknown result remains explicit evidence, not completed.
- Reuse shared exact transfer/parse proof primitives with bounded
  indexed lookups once for actual admitted view. A private pure
  resolver exposed to checker can return validated positive or
  unresolved per-retention native locator from this same shared
  proof logic; do not duplicate/re-implement weaker checker heuristic.
  Use original partition/slot consensus/owner prefix if necessary,
  no per-record whole-stream replays or novel cap increase.
  If existing replay requires actual published native cut context
  for full prior transfer authority, use that real admitted proof;
  do not manufacture cut marker or substitute fake parsed milestone
  (no new parser happened). Report unavailable if narrow proof cannot
  be established without broad rewrite. Proof results may be
  retrospective and/or prospective according to admitted inputs;
  never return success based on later suffix.

## 3. Checker capability, coverage and cuts

After this additive official contract version is verified
(tag/source/package registry URL, SHA256/SHA512 and pin), introduce
named explicit version set `playlistRetentionForContract` in intake.js
on then-current released checker main. Preserve native checkpoints/
clock/subtitle/readiness and the distinct, verified 0.22.0
native-forecast adapter (FORECAST_PREDICTION_EVENTS are capture
metadata only, not actual row evidence); extend capability hierarchy
without altering any existing literal mapping. Do not infer range/
minor or substitute guessed version. Add exact
historical decoder fence before bundled superset validation:
delivery-edge B6.a.p playlist-retained rejected in every previously
supported manifest, unknown new manifest version rejected. All old
delivery meanings unchanged. New grammar map in inventory B6.a.p
existing row, no extra row. A2 existing opening retain unchanged.
Both standard and fragment audit intake, exact source locators,
checkpoint analyzer/manifest/build digest and resume compatibility
follow existing rule; no cross-build checkpoint migration.

`activation.js` current AudioList separate still independently
requires B6.a.p; muxed/absent exact current observation excludes
only the separate branch. Unknown choice/ambiguous native owner stays
unavailable/undecided, not positive. A selected native retained
observation can prove fulfilled current row without repeated fetch
only after independent required row identity and current actual
scope match. No self-activation from retention target. A prior
successful parse without current native claim remains missing
(R5 shape). Explicit current unavailable observation for actually
selected track is actual logged unknown, no number, no complete
measurement or integration/causal claim. Do not convert unknown
into route exclusion, settled physical job or new work.

`physical-graph.js/operations.js`: add narrow shared resolver
proof-to-current B6.a.p result (existing native edge/provenance
pattern), exact current active action scope, preserve original
locator/identity. Reuse shared validated proof; no fallback to
generic outcome=success alone or generic open retained buffer
edge. A relation to earlier parser is value lineage, not newly
causal transfer service; if graph support needed, add only actual
non-work exact source relation and no calculated duration. No
full integration from same object/selection or null measured service.
`operations.js` focused proof gating currently refuses delivery
occurrence in selected audit without focused cut evaluation and
binds only relation=current. New retention proof must be recognized
by exact native current scope + validated shared retention result
(relation may be retained, precise identity), not bypass all
focused-proof checks or promote unperformed focused reducer.
If the new proof is a direct exact independent disposition, expose
only that disposition, retaining separate focused omitted-proof
diagnostics and no broad waiver. If actual prior focused proof
needed, keep missing/unknown until real proof present. No fabricated
delivery-cut "parsed" for mere retention. Public tests must show
exact same current retained/unknown result standard, selected audit
and all-cuts; do not paper over selected mode's intentionally
skipped graph ordering. No new resource or forecast model.

## 4. Protected acceptance cases / coordination

Separate protected writer may start pure contract source tests now
against immutable actual 0.22.0 base and the additive schema/replay
requirements above (first three fixture groups; synthetic only, no
real torrent). Do not add a public manifest version or modify package
pins in these tests. Final public adapter/manifest and cross-package
artifact tests (fourth group) wait for actual additive versioned
source, official tar and verification; use exact immutable release
facts, not future source hash assertions. Rebase against actual
released checker when its PR245 release completes, preserving tests
and reviewed source semantics. Server native fixture preparation
remains independent; no public claim until release.
- Valid strict native current retention row, original historical
  audio dispatch/body/parser chain with unique exact request/attempt
  and native receipt proof, real action revision advance, current
  inventory separate; exact same player/selection/item/alt-audio,
  distinct current op, verified current held row and original source
  locators, no new attempt/service/quantity/byte count. Actual
  previous action only with real still-current native lifetime.
- Different native owner, consumer/page, action/revision not current,
  wrong seek/generation, parse pointer phase/op/slot, item/selection/
  player/stream mismatch, wrong B5 or media parser, incomplete body/
  missing native receipt, absent/cancelled or wrong attempt/proof,
  duplicate disputed slot/ambiguous chain, replacement selection/
  player/track/quality/epoch or stale callback/retired owner; all
  fail closed even if same URL/index/buffer or bytes. Old parse
  but no current retention remains missing. Actual unknown stays
  logged unknown without positive/cached state.
- Before retained publication cut (even if native object exists in
  suffix), at exact later proof, later existing replacement/revision
  or conflicting variant: earlier immutable cut unchanged, current
  proof retracts/unknown when appropriate. Actual canonical owner
  aperture, losses/negative clock unaffected, no cross-scope
  hindsight. Exact native locators before/after, prior history
  separately reported; no fake new cut or progress evidence.
- Strict old manifests 0.21.0, 0.22.0 and each preexisting adapter reject
  new kind even under superset bundled decoder; new exact version
  retains all prior valid variants, checkpoint/native window and
  0.22.0 forecast-observation metadata capability as released; old
  0.21.0 still rejects all four forecast families. Standard/selected/fragment/
  all-cuts/resume exact proof parity, unknown unavailable numeric
  coverage; reject changed analyzer/source hash as usual. Bounded
  exact index comparisons; stop on genuine per-query limit, no
  cap increase. Existing test guards/refusal/pinned lint remain.
- Server independent fake pinned real HLS tests prove native parsed
  details versus installed/current exact owner association described
  in 08268db8; no added media/network/control work, trace off
  unchanged. Contract publish/verify then server and checker pins
  with root orchestration, combine B2 only if independently approved
  and compatible. One fresh matched field only after actual versions
  available and explicit owner authorization. R5 remains missing
  native current proof and nineteen genuine source losses; AC5 open.
