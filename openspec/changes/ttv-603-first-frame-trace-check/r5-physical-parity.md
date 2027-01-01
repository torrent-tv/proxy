# R5 exact physical trace parity (#603)

Base: reviewed combined checker feature acede173d6aeb96357689dc8d3ffdbfac8afd340,
not main. Root holds PR245 merge for this narrowly bounded correction.
Use existing actual trace schema/replay; no producer/contract changes,
forecast/scheduler changes, cap increases, all-cut architecture rewrite,
live actions or repeat actual replay in this stage. Independent protected
tests precede implementation. Keep the 19 genuine R5 source measurement
losses, capture scope, prior bound-prefix fixes and AC5 open.

Read-only actual R5 selected frame1 terminal2088 classification:
47 false claim diagnostics across seven allocations (20 reused,
27 withdrawn), 13 exact unavailable/derived residual pairs, 11 ReadQueue
enqueue-before-previous-end false-order diagnoses. Three Memory jobs
have no native release/end. One real activeMs mismatch and four explicit
negative clocks remain unknown. Evidence below uses only native sequence
anchors; no private owner/source/job IDs.

## A. Allocation ledger versus borrower and action lifetime

Source `services/encode/input-work.js:21–35`: Memory allocation creates
claim=allocation job. Requested/held/granted/refused/released and owner
job start/end belong to the allocation. Reused/withdrawn are emitted
through the borrowing request job (P8.v/P8.a), and actual demand-add/
remove on the allocation identifies that borrower in demand. The
request, allocation and actual copies have distinct lifetimes. Example
R5 claim owner requested15643/granted15644, reuse16128, borrower
withdrawals17614/19719, true release19727/end19728. Every one of all47
diagnosed borrower claims is corroborated by exact work-range demand-
add/remove on allocation job naming borrower, within four native rows.
Seven actual allocation identities; no native resource missing.

`physical-work.js:projectResources` currently groups by native owner/
claim/epoch but line353 insists every row same job as first, and
withdrawn closes physical claim. Do not remove strict generic check.
Add narrow explicit input-memory/memory claim handling only:
- Establish exact unique owner allocation model (native incarnation,
  job=claim, Memory process, resource=input-memory, same epoch, valid
  owner lifecycle, actual requested→granted or actual held witness).
  Preserve generic ledger behavior and strict existing capacity,
  invalid/conflicting quantity, lifecycle, owner and epoch checks.
  Owner allocation identity remains separate from borrower. For an
  omitted/ambiguous grant, or foreign owner/job/claim, remain unknown;
  never attach to an allocation merely by shared output/source alias.
- Accept distinct reuse/withdraw as participant changes only if same
  claim, owner, resource, memory kind, exact amount/unit (bytes),
  allocation live at that native mark, independently valid borrower
  P8.a/P8.v lifecycle in native owner; match exact allocation work-range
  demand-add/remove with demand=borrower job and its actual file/range
  sequence/lifetime. Producer emits one or more demand ranges and claim
  transitions in the same synchronous operation: use their exact native
  identities and bounded ordering, not a hardcoded ±4 sequence heuristic
  or a single assumed identical range. Track per-claim+borrower demand
  active set/range identity; distinct independent add/remove epochs
  support genuine reattachment, duplicate or unpaired transition is
  invalid/unknown. No scanning every range for each borrower: group
  by owner/epoch/claim/demand and validate exact lifecycle in sequence.
  If producer writes claim before its matching range in same group, a
  prospective cut before the corroborating row may not certify it yet.
  Every proof uses only admitted current view and native locators.
- Only native allocation owner release terminates the allocation
  occupancy (or exact owner refusal/withdrawal according to existing
  generic grammar, never the borrower branch). Actual borrower
  withdrawal removes its membership only; retains other borrowers,
  keeps allocation physically held even with zero borrowers. No new
  bytes or service for reuse. Resource interval must count granted
  amount exactly once across all borrowers and changing membership;
  existing pool-level overlap union/sum counts actual distinct claims.
  Add evidence locators without cloning allocation spans. If borrower
  facts cannot be bound, do not use them to change ownership, and remain
  explicit loss/missing-owner diagnostic rather than inventing release.
- Three actual open Memory allocations starts15424/15434/15444,
  grants15433/15443/15453, 3,612,222/1,047,388/1,188 bytes, all reused
  across later actions; last browser action detach native25340–42,
  no allocation release/end in captured window. These are independently
  evidenced physical grants, not a requirement for allocation closure
  at every action terminal. In `physical.js` expose minimal exact
  per-allocation ledger fact (start/grant, current admitted valid held
  state, release or none, participant transitions) to `operations.js`
  existing physical model/operationFacts or a small dedicated accessor.
  For current Memory occurrence only, distinguish actual granted
  physical resource still held at end of admitted view from missing
  required operation closure. Existing operations.awaitingTerminal
  (~976) wrongly treats any started generic job without end as needing
  completion when action finishes and no other final dependant remains.
  If exact grant still held, report active/unknown allocation with
  explicit reason such as allocation-held-at-cut, null physical end,
  null unmeasured work/service, no manufactured terminal,
  no completed/cached/settled claim solely from grant or future user.
  The action's independently proved attachment/detachment or fulfilled
  input may close its demand, not the physical resource. Do not turn
  grant into action success or retained source proof. Avoid missing
  physical terminal diagnostic solely for properly observed grant
  which has no independently due release; coverage remains partial/
  unknown when closure/measurement unknown. If release was independently
  required or grant/lifecycle invalid, missing terminal remains.
  No broad change to other generic job/demand closure rules.
  Prospective use only currently admitted grant/demand facts; later
  release or attachment cannot certify earlier scope; retrospective
  report may show later actual release while earlier cut stays active.

Protected A: two borrower jobs (different page/action/revision permitted
only with exact native bindings) reuse one exact allocation, distinct
demand ranges, withdraw one then other; amount once, no end until true
release, correct intervals/locators and no false diagnostics. Add
separate overlapping allocation, verify resource sum and union;
repeat/duplicate reuse, repeated remove, wrong claim/owner/resource/
epoch/unit/amount/demand/file, stale/nonexistent borrower, no grant,
ambiguous/unpaired ranges, true conflicting owner release still reject.
Prospective cuts before corroborating range, before grant, while both
borrowers, after last withdraw with no release, then actual release and
job end. Action terminal while valid grant remains open (no later data
needed): no manufactured physical terminal, no complete coverage;
absence of grant or known release obligation still missing. Same
behavior standard/selected audit/all-cut via existing shared physical
model, exact source locators, unchanged ordinary claim fixtures.

## B. Distinct opening evidence and derived residual

All13 R5 duplicate-counter/sample pairs are intentional distinct native
sample IDs for same actual encoder opening bracket, first unavailable
(device-unavailable), later DERIVED residual {startup,run,output}.
Example native15907 unavailable→16229 derived residual-startup,
16208→16776 residual-run, 18620→18806 residual-output; later sample
has no activeMs. The exact producer `services/encode/run-work.js:
opening/derivedOpen` states missing actual decoder activity and a
computed residual separately. Shared `contract/actual-trace.js:
sampleReadings` validates exact sample IDs/signatures independently.
Checker `physical-work.js:projectWork` first group by sample ID is
required; second groups all same owner/job/resource/kind/start/end/epoch
and rejects both, ignoring legitimate semantic distinction.

Narrow only this exact pair in second group, after exact accepted shared
replay: native encoder job/resource, kind=open, distinct owner-local
sample IDs, exact same bracket/epoch, unavailable reason=device-unavailable
then later derived provenance with exact supported residual calibration
and unit ms, no measured active service. The actual opening and
derived evidence remain separate original locators, no conversion of
derived residual into measured decoder time, no numerical service/rate.
Never exempt conflicting same sample ID, same-measurement duplicates,
multiple competing derived residuals or wrong kind/profile/bracket,
reverse order or malformed value. Do not make generic same-bracket
acceptance looser. Preserve unavailable/derived evidence in physical
job/report; no price or new job.

Protected B: exact unavailable open plus later unique residual startup/
run/output fixture, shared verifier accepted and original locators,
no duplicate diagnostic, service absent; old unavailable by itself
remains unknown. Same sample ID conflict, actual duplicate measured
interval, two competing residuals, different kind/resource/owner/epoch,
wrong calibration, reverse order all retain existing fail-closed
behavior; no data from later derived prefix available earlier.

## C. ReadQueue blocked enqueue is not predecessor completion

All11 false orders have typed ReadQueue queue reason=lock-occupied,
predecessor currently active, actual later acquire after predecessor
release/end. Representative native13313 queue read562 names read558,
end13328, read562 acquire13330 and release13349/end13350. Other queue/
prior-end/acquire tuples 13458/13615/13616, 13468/13615/13740,
13476/13615/13757, 13486/13615/13763, 13506/13615/13777,
13769/13775/13868, 14844/15164/15165, 14936/15164/15187,
14943/15164/15292, 21722/21782/21783.
`services/media/ContainerOrchestrator.js:#queueRead/#drainReadQueue`:
when queued, predecessor=activeLock.id on same stream. Acquisition is
later actual queue pop, release then finish; intervening other locks
may consume time. `physical-graph.js` generic opening-op predecessor
edge predecessor.end→queue incorrectly reverses actual time.

Only ReadQueue queue/lock-occupied predecessor: verify exact earlier
active predecessor native owner/resource/lane and lifecycle (acquired
before enqueue, still held at enqueue; matching explicit release/end),
then exact waiting occurrence's own acquire after queue and predecessor
release/end, same owner/epoch/native physical lock resource/lane
and correct op lifetime. Construct causal edge prior release/end→own
actual acquire, proof locators include original queue and endpoints.
Queue remains demand/wait start; no causal backward edge or attribution
of entire wait to first blocker (intervening lock legitimate). If
pending/cancelled before acquire, no release-completion edge; report
actual pending/unknown or cancellation, not fabricated acquire. If
proof contradicted or wrong predecessor scope/resource/lane, keep
diagnostic; no blanket relaxation of predecessor checks. Existing
blocker/competing and other row references unchanged. Use indexed
opening operation model's exact lifecycle events (no per-edge
whole-record scan); preserve order/cycle guard and bound checks.

Protected C: active first lock, next typed queue before first release,
actual later acquire (also intervening third lock), read-only same
native owner/lane, exact edge endpoint and native evidence; no false
invalid-order, no asserted first blocker measured whole duration.
At cut before acquire, no future edge. Cancellation without acquire,
wrong owner/op/resource/lane, old lifetime/nonactive predecessor,
missing release or acquire, acquire before release, duplicate/conflict
retain explicit unknown/invalid as appropriate; generic predecessor
negative tests unchanged.

## D. Genuine gaps unchanged

Native17507 measured active 923.438630ms vs exact same-clock union
921.276063ms (excess2.162567ms). Do not relax elapsed-time order checks,
clamp or reuse a service rate. Producer uses independent work.now()
and suspend/resume publication; any producer correction separate
decision. Four browser negative clock observations359/1361/4008/4808
explicit request-mismatch/stale-revision twice each; measurement/
integration unknown, no invented age or clock correction. Existing
19 genuine source losses and selected omitted focused proofs unchanged.

Run only focused no-torrent protected synthetic suites under CPU/refusal
guard, independent source parity review and project static checks;
full pass belongs CI. No actual R5 replay until separate review and
authorization. No claim complete capture, all cuts or AC5.

## Implementation evidence

Input-memory occupancy now follows the exact allocation owner's requested/granted or held ledger and actual owner release. Accepted allocation demand ranges are indexed by native owner, claim and epoch, then by exact borrower; add/remove cohorts follow the native sequence and exact range identities, not a proximity heuristic. The creator envelope permits the producer's initial owned demand without a reused marker. An independently established lease can withdraw after the P8 request ends (EncodeInputs finishes preparation before OriginalInputStore later releases the lease); new reuse still requires the live request. Invalid borrower evidence neither creates nor releases an allocation. Source/file, request lifecycle, borrower claims and exact range evidence are recorded once on the resource, rather than duplicated in each atomic overlap interval. A current held allocation with independently accepted, still-current demand detachment remains executing with no physical end, work or service; other mandatory terminal checks are unchanged.

Only distinct shared-verifier-accepted unavailable opening and derived residual pairs on the exact native encoder job/resource and bracket avoid the duplicate-bracket diagnostic. No residual becomes measured service. The actual work origin may precede the job row publication because startWork samples it first; the first output and both publications remain within the witnessed native order. The genuine measured active-time excess remains rejected. ReadQueue's lock-occupied enqueue now verifies the exact prior acquisition and native lock lifecycle, and places the dependency at the queued occurrence's own later acquisition with both endpoints and the original enqueue evidence. No edge is asserted while waiting or upon cancellation without acquisition.

The refusal-preloaded integrated focused suite passed all seven protected cases and twenty directly affected earlier physical/resource/counter/causal controls (27/27, 1.773s). The ten directly affected assertions passed after the exact retained-demand reattachment, publication-origin and aggregate evidence refinements (10/10, 0.438s); the ReadQueue implementation was unchanged after its passing integrated run. No failures, skips or TODO. No R5 capture replay or field acceptance is claimed.

Owner-ledger contradiction is now distinct from an invalid borrower. At the first contradictory native owner assertion, the disputed allocation ceases to supply a known amount or a definite release in the current report. The resource retains an unknown open extent and the original owner claim locators/diagnostics; only borrower proof wholly before the contradiction can survive. Later borrower claims cannot establish authority from the disputed grant. An earlier prospective cut before the contradiction still has its exact positive grant. The corresponding two independently protected conflicting-grant/wrong-release cases and the seven prior physical cases passed (9/9, zero failures, skips or TODO, 0.093s); no actual capture was replayed.
