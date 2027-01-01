# Selected audit: indexed witnessed owner-window prefixes (#603)

Base: official released checker source
`bd098058d293eb1a1b70f82c7d9071fdd491998f`, published proxy artifact
verified separately. Scope only the selected audit owner-window prefix
fallback; regular stream path and standard batch oracle remain unchanged.
No cap increase, graph rewrite, producer/contract changes, new field work,
or acceptance claim.

## Actual R5 measured refusal

The saved R5 frame-1 terminal cut (browser sequence 2088, revision 4)
returned exit 2, field evidence-comparison-expansion: used 94,721,
attempted 107,927, limit 100,000. The increment is exactly 13,206
(the number of supplied proxy owner records); native worker has 14,685,
browser 5,989, total 33,880. Proxy window 13,082..26,287, worker
14,126..28,810. Native start receipt browser143; sample627 rev1, proxy
13,427/worker14,239; end5984. At terminal rev4, the rev1 sample is not
authority for the current scope. There are six matching positive clock
prepare candidates for revision4: browser 1465/1577/1624/1740/1915/2057
match exact native proxy prepare 17685/17856/18209/18826/19210/19528,
window lengths 4,604/4,775/5,128/5,745/6,129/6,447 (sum 32,828).
The current selected batch path in evidence.js:auditJoins.prefix charges
the whole 13,206-owner scan for each starts.has(owner) call before
provedPrefix; six such calls alone cost 79,236, regardless of returned
length. The 94,721 prior count is consistent with seven such scans
(92,442) and 2,279 other units; this is not an instrumented call census
and may include other joins/owners. No actual replay was run for this
planning amendment. Nineteen explicit worker source-alias capture-gap
losses and two missing capture-window-boundary findings remain facts;
no self loss found. 673 markers, zero replayed on refusal. Fixing this
resource guard does not certify the field.

## Exact minimal lazy prefix index

Keep `provedPrefix` unchanged as oracle. Its result for one boundary
is the exact canonical ordered owner sequence range from an independently
witnessed aperture to boundary, with every slot visible at the boundary's
native publication. The existing immutable `index.slots` already maps
native owner+sequence to all original candidates. Avoid a second whole
owner scan, sort, or full-owner plan for every query. A small private
helper/module called only by auditJoins.prefix when starts.has(owner)
can reuse that slot index; no change to standard or checkpointed
indexed-admission behavior. Existing indexed-admission-remote.js ownerPlan/
checkpointPlan provide independent equivalent segment invariants for
review, not a second high-cost global index or cyclic import dependency.

- Resolve each native slot lazily once per audit (owner+sequence map).
  Select earliest visible assertion by native publication; exact repeated
  copies retain original first source locator, conflicting distinct
  records establish first conflict publication (including same-time
  dispute). Because actualTraceRecordKey includes at/observedAt, copies
  have identical publication. Preserve all variants in the immutable
  index. A candidate is canonical at cutoff iff earliest publication <=
  cutoff and first distinct publication > cutoff; later dispute cannot
  erase earlier prefix or later rescue that slot. Charge actual candidate
  and distinct-key/variant visits when compiled, not all unrelated
  owner rows. Exact visible stream begin override in ordinary old window
  can be checked by slot1 (validator requires stream begin sequence1);
  checkpoint mode always starts at declared witnessed fromSequence,
  even with an earlier begin. Do not select start from a later assertion.
- Per exact start descriptor create a lazy sequence-ordered plan
  (key includes owner/from, checkpoint flag and if checkpoint capture,
  page, producer, partner, epoch, throughSequence, exact start marker
  record/slot; evidence must be verified by existing visibleWindowStarts,
  not cached validity across missing/changed browser witness). Extend
  only previously unseen positions from start through requested boundary
  via exact slot lookup. Retain original canonical candidate entries and
  prefix cumulative max/min publication thresholds, permanent structural
  barrier (gap, regression of native publication, unnamed/self loss or
  discontinuity). A query into already compiled range selects the
  precomputed prefix threshold at that ordinal: all slots visible iff
  max publication <= boundary publication < minimum conflict publication.
  Same native sequence exact endpoint record key; no cross-clock
  comparison. Missing slot or permanent barrier rejects this and later
  prefixes for that start, but earlier prefixes remain queryable. Store
  only actual supplied rows; reject absurd from/through before looping
  (safe integers, span cannot exceed owner candidate count).
- Checkpoint-specific structural extension exactly mirrors
  `validCheckpointPrefix`: first record equals witnessed startMarker,
  native producer constant, no stream record, no paired-owner loss/
  discontinuity, all checkpoint marker capture/page/epoch fields same,
  unique nonce per aperture, no interior start, no interior end.
  End is valid only as last row; later extension fails at the next
  ordinal without invalidating previously queried end. Track nonce set
  incrementally per aperture; source alias loss stays present as a
  fact (self/unnamed/paired interruptions fail as oracle). Distinct start
  descriptors must not borrow a prior nonce/barrier/through result.
  Multiple starts allowed in helper subject to already existing manifest
  restrictions; charge repeated visits for legitimately overlapping
  plans, bound by unchanged query work budget.
- Return the same array of original entry references in sequence order
  (or []) as existing provedPrefix for callers which use it in
  sameSegment/workerReceipts/admitted map. Materialize only exact requested
  valid prefix, charge actual returned row visits; cache exact successful
  arrays by descriptor+boundary sequence/publication+key if reused,
  never cache a denial across a newly witnessed start. Do not mutate
  cached array and preserve canonical original source locators. A query
  whose endpoint's own publication has not seen a later conflict is
  valid even if retrospective input contains the conflict. A later
  browser scope change is handled by unchanged admission boundaries,
  not by using cached proof as permission.
- Work accounting: compile only touched slots and charge each real
  candidate/structural extension, query lookup and produced row visit;
  retain all current keyed join charges. No charge for an owner-wide
  scan not performed and no uncapped work hidden by cache. Bound
  construction/map accumulation and cached materialized row volume by
  same 100k budget; counters for slot candidates/extension rows/cache
  hits/materialized rows if useful for deterministic tests, no new
  public semantics required. Actual six proxy spans can share <=6,447
  slot compilation/structural extension positions vs six full 13,206
  scans, while exact materialization 32,828 rows (less when duplicate
  query cache hit); later readiness/response contributions still charged.
  This is measured input shape, not promise that next guard cannot
  occur; stop/report actual next limit if independently approved replay.
- No edits to indexed-admission-remote/proofs, graph, report verdict or
  source-capture mode. No changes to named loss diagnostics, observation
  watermarks, clock quartet/IPC or worker authority; paired native
  sample still observational only and valid only when both prefixes
  independently proven. Keep ordinary real begin preference and
  historical window oracle exact. Do not globally admit earlier
  pre-window rows on clock/response. Index immutable input only; no
  persistent cache across different scenario/manifest/analyzer.

## Protected deterministic tests

Independent writer in narrow new test or existing native-window test:
- Build exact arbitrary native start above 1, preceding rows unrelated;
  repeated increasing/decreasing/out-of-order query boundaries and
  two independent starts in same owner, same sequence different capture/
  marker/partner/epoch/through. Compare full admitted entries (original
  locators, scope, order and watermarks) against unchanged standard
  provedPrefix via admittedEvidence; no merely aggregate equality.
  Old regular begin and historical Drain window with/without visible
  begin, source order shuffled, same-time duplicates and original
  chosen source locator remain exact.
- Same native slot later disputed, earliest assertion out of delivery
  order, same-publication dispute, exact repeated copy, regression,
  gaps, native self/unnamed/paired interruption, unrelated alias loss,
  stale/missing witness, duplicate nonce, wrong epoch/producer/capture/page,
  interior start/end and query beyond through. Earlier valid prefix
  remains valid before dispute publication, later denied, independently
  re-witnessed start cannot use stale cached result. Alias loss remains
  present and global capture/coverage incomplete. Sample without
  independent request watermark still cannot activate proxyObservation.
- R5-shaped deterministic tape one proxy window 13,206 rows with six
  current clock boundaries at exact spans above; irrelevant earlier/later
  rows and 14,685 worker rows (no worker receipt current scope), exact
  quartet/receipt fixture. Independent standard batch oracle equality
  with selected audit cut and no evidence-comparison-expansion at default
  cap. Assert actual slot visits proportional to longest needed prefix
  and materialized spans, not full owner*queries. Separate exact
  duplicate-boundary query exercises cache hit and no re-materialization.
  Deliberately adversarial conflicting/candidate-heavy or many legitimate
  unique long queries still refuse unchanged budget; verify actual
  attempted charge and no false proof. No arbitrary huge test timing
  threshold; deterministic counter assertions and bounded timeout.
- Existing native-window/lifecycle/public 0.21.0 tests, historical
  standard/audit and all-cuts resume parity unaffected; independent
  test plan covers exact version and source line locators. Changes only
  isolated selected audit implementation and necessary private test
  support. No broad/full local replay; one actual saved selected terminal
  benchmark only after review/explicit authorization, old outputs retained.

Open acceptance: AC5 remains open; R5 alias losses and incomplete capture
are real evidence limitations independent of this resource correction.

## Implementation evidence

The selected audit now resolves only requested native slots against the immutable slot index. An earliest exact assertion preserves its original source entry; the earliest distinct assertion establishes the conflict publication. Each witnessed aperture separately accumulates contiguous native slot entries, nondecreasing publication and minimum conflict publication, with the original checkpoint marker, capture/page/producer/partner/epoch, through bound, nonce uniqueness and terminal constraints. A structural barrier stops later extension but does not erase the earlier valid prefix. The ordinary historical visible stream-begin override uses only slot one; native checkpoint mode always starts at its independently witnessed aperture. Exact valid endpoint arrays are immutable and reused only after the current descriptor and endpoint key pass verification. The standard `provedPrefix`, ordinary stream plan and separately indexed all-cut cursor are unchanged.

The unchanged 100,000 evidence-comparison guard charges each actual query, slot lookup, candidate visit, aperture extension and newly materialized returned row. The protected R5-shaped test admits the exact standard 6,447-row largest prefix across all six current clock requests (32,828 total returned rows) with total charged work below 65,000; two identical endpoint lookups consume fewer than 100 additional units and do not materialize again. Excessive distinct output prefixes still hit `evidence-comparison-expansion` at the unchanged cap. All seven protected cases and 23 directly affected earlier native-window/lifecycle, selected/causal, clock and subtitle public compatibility cases passed under the refusal preloader (30/30, zero failures, skips or TODO, 5.239s). This result is synthetic exact-oracle parity and a bounded-work assertion, not an actual R5 replay or a field acceptance claim.
