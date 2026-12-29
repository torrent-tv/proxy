# Actual first-frame evidence test plan

## Scope and risk

The contract package owns the wire format and replay. SourceWaitTrace owns proxy request evidence. The worker owns the operation that adds a source. A proxy-side cache and pending reads in the pool adapter can satisfy demand without another worker read. Losing a viewer, conflating two workers or accepting a clipped record makes reconstruction invalid. These boundaries require positive, negative and interleaving cases. Peer selection, encoding policy, estimates and the retired P15 have no new decisions.

## Levels and commands

Run the focused integration and contract checks with `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/actual-action-trace.test.js`. The source-add owner receives an injected acquisition function. No worker thread, network, media process or torrent client starts. The browser plan covers user intents and clocks. An installed Home Assistant proxy, a browser with tracing enabled and their paired logs supply the end-to-end evidence. Repeat the same actions with tracing disabled and compare frame decisions, visible interruptions, bytes and emitting time.

## Cases and observable interface

The extension of the existing wait trace is version 2. Records use `producer` (browser, proxy, worker), opaque `incarnation`, positive safe integer `sequence`, monotonic `at` in milliseconds and discriminant `event`. Stream records have phase begin/end, with the end's inclusive highWater equal to its sequence. Action records identify page and existing frame action with flat `page`, `action`, `revision`, `originAt`; phase begin/revise/end and terminal outcome success, failed, cancelled, superseded, timeout or no-frame. Revision is the frame revision. An identity record can bind a wait, attempt, overlay sequence, generation, consumer or request to that action without changing its origin. Trace requests carry the existing wait headers plus a bounded JSON x-ttv-actual-context with page, action, revision, consumer, generation and request. A receiver checks viewer ownership independently of these claims.

Jobs have an owner-scoped job id, process and resource. Each dependency attach, detach or satisfy identifies jobOwner and job, page and action. Independent jobs may reuse local ids in different incarnations. The package entry envelope.js exports validateActualTrace(record), returning null for valid and {reason} otherwise, and reconstructActualTrace(records), returning {complete, reasons, jobs}. Each job exposes owner, job and dependants (objects with page and action). Input order is arbitrary. Deduplicate an identical record by (incarnation,sequence), flag a conflicting duplicate, absent stream ends or sequence numbers, loss and missing identity. No ordering across clocks. Fixtures below are reusable by prediction and completeness consumers.

Exercise source discovery, two concurrent demands, removal of one demand, reuse of the same run token, a cache hit and worker restart. Pass requests through the actual installed hooks and two calls through the source-add owner with a deferred fake acquisition. The worker-side source-add producer is accessible without worker startup as createSourceAddJobs({incarnation, now, emit, acquire}) at the worker channel boundary. Its add(sourceKey,context) returns the acquisition result, detach(sourceKey,context) retires one demand and close() reports interrupted evidence. The production ADD_SOURCE path delegates its shared work to this same owner. Changing the emitter must never change acquisition results.

Malformed, absent, oversized and unknown private fields, positive and invalid sequence values, URL, filename and credentials are exercised at logging and schema boundaries. The accepted line passes through the real client-log route under its configured cap. Job and action phases, dependency satisfaction, source/output identity, quantity provenance, loss and restart are distinct. A cached or repeated observation must not allocate another job. A missing stream never demonstrates success.

## Rules and exit

The pre-implementation run must expose the absent v2 edges and package reader. Event-controlled promises replace timers. Only the changed test files run locally. The repository Required checks run its full pass/fail command in CI.

Output dependency cases exercise the existing SourceWaitTrace.source event with the encoder's runToken, repeated begin and the real end. SourceWaitTrace.detach(sourceKey, context) removes one viewer. Quantity records use job, unit, total/done/remaining, activeMs, sampleStart and sampleEnd with measured/derived/projected provenance. Unavailable requires a bounded reason and inapplicable has no invented values.

## Supplemental AC coverage

The shared reader and real sink must reject invalid values independently:
opaque ID length 128/129, opaque URI prefix, zero sequence, invalid terminal
high-water, invalid job outcome, an earlier-than-origin terminal, fabricated
quantities for an inapplicable wait, unknown owner/epoch or reversed clock
bounds, valid largest fields whose combined record exceeds the actual line
budget. On reconstruction distinguish explicit loss/discontinuity from
complete evidence, nonmonotonic producer observations from independent clock
origins, an unfinished action despite a complete enclosing stream, and a
revised action whose original mark changes.

The emitter may record a first frame captured earlier than its confirmation:
the canonical capture `at` and the actual `observedAt` must both survive,
and the producer's observation chronology must remain complete. A future
capture is invalid, not a fabricated measurement. An unused emitter must not
emit a stream on close. Worker success must satisfy the retained viewer even
after another leaves. Use the actual request hook with an independently
rejected owner and malformed/oversize context (no attribution); and send
invalid/oversize private text through the real client-log route (explicit
loss, no raw private fields). All cases use deterministic injected
acquisition, clock and logging only. Run the supplemental and initial files
with the no-torrent preload; required full CI remains unchanged.

Red verification against the independently written test base 36b5167b:
10 supplemental cases, 10 intended evidence assertion failures marked todo,
zero unexpected failures. Each terminal capture states its explicit
`endedAt` as well as the capture argument. The paired timestamp test drives
an intervening identity observation before late confirmation.

A producer can capture multiple events at the same monotonic tick. Reverse
arrival of that stream must still order attachment and detachment by its
sequence; a stable sort on clock ticks or arrival order is not sufficient.

## Review round: actual owner integration

Cover the concrete findings in proxy PR 192 review, independently of the
implementation. Drive the actual seek route, registered viewer/assignment,
trace request hooks and deferred source registration before and after viewer
replacement. A legitimate raised generation crossing the seek must yield the
same playback result tracing enabled/disabled, retain evidence and exclude a
forged or obsolete claim. Drive source and output owners with two selected
files on one source, two independent F1/F2 runs and a failed terminal. Only
actual dependants receive completion, never a different output's viewer.
The shared reader rejects no terminal on a closed job stream, dangling
dependent actions, incompatible revisions and conflicting terminal states.
Clock record validation checks measured same-clock brackets, not simply an age
number: ordered capture/request/prepare times, independently shifted browser
receipt times and derived bounds. The actual sink records loss rather than
raw private address or media filenames. Retained source handles and a traced
viewer joining an originally untraced pending acquisition leave playback
decisions unchanged and record the cache or missing earlier interval without a
fabricated fresh start. Use the real pool wrapper and fake worker/acquisition
boundary only. All supplementary cases run with the same no-torrent preload.

The review-round red run against the independent test base: 31 todo evidence
assertion failures (20 previous cases and 11 new real-boundary/reader cases),
zero unexpected failures. The previously accepted tests retain their
assertions, with three fixture corrections required by the clarified shared
contract: provide actual clock brackets and exact derived bounds; serialize
authentic browser rows through the browser sink and validate proxy rows
separately; supply an actual shared output/file owner to the same-run fake.
The pool case fakes only the worker client and the retained acquisition; the
real adapter must forward late demand and observe the cached handle without
another acquisition. The owner-level whole-source fixture asserts the
explicit cache observation with no work start. Verification of the actual
whole-source dispatch remains a separate production review requirement.

### Review-round mutation extension

Exercise invalid but internally arithmetic-consistent capture intervals,
negative clock readings, unknown epochs, and stale same-epoch data with or
without explicit request relations. Include a valid paired age stream as a
control. Reject dangling input/action identities, duplicate starts,
unbalanced suspension, non-increasing revisions, foreign dependency writers,
duplicate/late attachments and premature/failed satisfaction. The actual
browser sink rejects anything but a canonical trace prefix, its own producer
and page incarnation. Confirm correct current-file/output owner even when two
outputs share one file; same-source replacement with reused viewer ID is still
a different owner. Reject contradictory source/file/generation claims and
expired viewing; crossed older requests retain evidence but cannot replace
current demand. Repeated terminal-run observations cannot create work.
Acquisition, pending joins and retained handles return the same data even
when diagnostic callbacks throw. Include cancellation while worker work is
forgotten and the retained viewer's next encode run after its peer departs.

### Review round two

The exact review head introduced eight additional boundary defects: exercise
a same-source new file choice through its actual route; require each completed
producer stream, job/demand, cache and quantity to have valid owner links;
distinguish reused request names by generation/revision; loss on observational
expiry/eviction and late joins must not invent a start or terminal; reject raw
semantic private values, case-variant/duplicate transport context, coercion
failures and embedded trace-marker impersonation. Use valid positive controls
and deterministic fakes. A complete fixture must include a terminal disposition
for each attached demand, including satisfaction after a successful job.

### Third review

A cache hit is owned only by the proxy or worker that retained the source.
Exercise successful closed replay from both real owner roles, and refuse
browser-forged cache evidence even with an otherwise complete browser action.

### Explicit retry integration

A frame action retains its origin and failed attempt evidence when an explicit
higher revision retries a failed, timeout, or no-frame outcome. Successful,
cancelled and superseded actions never reopen; repeated or obsolete terminals,
non-retry revision changes after finalization, and changed origins remain
invalid. Verify all terminal outcomes are present in reconstructed events.

### Package contract

AC-4 requires the public actual-trace module to ship in both the contract and
proxy npm packages and to be importable through the explicit contract export.
Extend the existing exact manifest and packed-file comparisons to include
`actual-trace.js`, retaining all existing files and rejecting extras. Run the
selected package tests with
`node --require ./test/no-torrent/support/refuse-torrent.cjs --test --test-name-pattern="the contract's package|the script and the six files" test/no-torrent/contract-document.test.js test/no-torrent/install-native-package.test.js`.
On the old base all three marked AC-4 checks must fail because the module is
absent from the corresponding package listing or explicit export.

An obsolete terminal alone must leave the new retry revision incomplete, even
without any subsequent valid terminal to expose the conflict.
