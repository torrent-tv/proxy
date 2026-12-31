# #603 review interface clarifications

This fixes only machine-test field names for the frozen review batch.

- **Window proof:** The existing `captures[role].owners[]` declaration
  has `incarnation`, `fromSequence`, `throughSequence`, `start`,
  `end`. The latter two are existing locator objects
  `{role,line,owner,sequence}`. For cross-role proof, both locate actual
  independently recorded positive observations in another role that
  explicitly witness the target incarnation and the corresponding
  inclusive sequence watermark (first/last); validate the exact typed
  receipt/owner/sequence link, role and scope, and every intervening
  target sequence. A locator's owner/sequence identify the observing
  record, not the target; the target identity/watermark must be in the
  actual independently recorded witness. Negative receipts, self-records,
  ordinary first/last events, or matching min/max copied into the manifest
  are not proof. For separately retained immutable capture provenance,
  the explicit proof coordinates are `role`, `incarnation`,
  `fromSequence`, `throughSequence`, `sourceSha256`, `start`, `end`
  and an independently anchored artifact SHA-256. Verify the actual
  retained source bytes and capture-boundary record against that independent
  anchor. An assertion or checksum supplied only by the editable scenario
  is not independent; when no supported independent artifact/watermark
  exists, return `missing-capture-boundary`. No new producer event or
  trust in fabricated sidecar provenance is authorized. A positive fixture
  can use existing exact cross-role witness records; a partial source or
  missing bound never upgrades.
- **Selector mapping:** `inventory.rows[].mapping.selectors` is the
  array already in the report. An active mapped row must have actual
  owned selectors there, with `event` array, `owner` array and exact
  applicable discriminator/identity fields. Retired rows do not gain
  a current selector. The orphan control verifies a positive
  `orphan-requirement` diagnostic.
- **Deterministic traversal exhaustion:** add optional CLI
  `--max-traversal N`, a positive integer lower-only override of the
  built-in hard traversal budget, measured in visited graph nodes/edges
  during critical-path reconstruction. The caller cannot raise the hard
  cap. An otherwise small valid path requiring more than one visit, with
  `--max-traversal 1`, reaches real bounded graph traversal and returns
  exit 2 with `limit-exceeded` in the final report, including the
  affected action; invalid argument syntax remains `invalid-input`.
  It is not a request to add a new scheduling limit to the product.
- **Resource samples:** `physical.resources[].samples` is an array,
  also at `cuts[].facts.physical.resources[].samples`. The exact
  admitted busy-period sample has
  `{owner,resource,value,unit,provenance,sampleStart,sampleEnd,participants,evidence}`.
  `participants` is an array of the unique physical job IDs (the IDs in
  `physical.jobs[].id`), not labels or count alone. The protected example
  has value 10000, unit bytes/s, provenance measured, sample bracket
  1100–1190 owner-ms, participants matching both header-copy and
  stretch-copy, and source locators at proxy sequences 7, 8 and 10.
  Before the late participant locator is available, this numeric sample
  is absent from the cut's samples array. Preserve scoped unavailability
  in diagnostics rather than invent a rate.
