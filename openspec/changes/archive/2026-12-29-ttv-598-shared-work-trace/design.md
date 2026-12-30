# Shared work evidence

## Existing interfaces

Base b4dc46d4 includes the #596 actual-event envelope and the #574 seek
contract. `contract/actual-trace.js` exports `validateActualTrace`,
`createActualTrace` and `reconstructActualTrace` through the shared package.
`SourceWaitTrace` in `utils/wait-trace.js` uses validated request contexts
and exact file/output ownership for run demand. The worker forwards its
own records on the existing worker channel; the proxy preserves their
incarnation and sequence. The browser owns the original action and sends the
same context. `seekId` is compared for equality only.

Use the existing lifecycle and action dependency records wherever they express
the fact. Extend their shared typed record vocabulary for the additional
process codes and the observations below. The current process allowlist
omits W10 and the six named boundaries, the current action identity variant
does not bind job-to-job resources and ranges, and the quantity variant
does not carry a claim transition or service scope. Put validation and
replay of added records in the shared contract, and document their field
forms, units and owners in `docs/logs.md`. Keep the browser request and
existing record forms valid. Verify mixed streams with the shared reader on
the completed contract. Add changesets for the proxy and shared package.

## Evidence interfaces

Fixtures can capture records through the existing public
`createActualTrace({ producer, incarnation, now, emit })` sink and call
`trace.write(event, fields, captureAt)` and `trace.close()`. Keep
`validateActualTrace(record)` returning `null` or a bounded `reason` and
`reconstructActualTrace(records)` returning `complete`, `reasons`, `jobs`,
`actions` and `identities`. Add `work` to the reconstruction result: the
unique validated shared-work records in owner-local sequence order, with
cross-owner references left explicit. `quantities` retains the validated job
snapshots, also in owner-local sequence order and separate from service rates.
Known progress balances its total, and the sampled interval and active duration
fit the owner's observation bracket. Fixtures choose a cut by each owner's
inclusive sequence or by `observedAt ?? at` on that owner's clock, then call
the same reader on the prefix. A prefix can be incomplete and still expose
its observed work. Test the owners through their existing entry points and
capture their serialized records as well as testing the contract directly.

### Wire vocabulary

All added records carry the existing envelope. Below, a job reference is
`jobOwner` and `job`; omit `jobOwner` for the emitting job owner. Each new
variant requires these fields where listed unless marked conditional. Fields
specific to a range coordinate, optional linked fact or unavailable value
are omitted when absent. New `job.process` codes are `W10`, `Memory`, `Header`,
`Stretch`, `Open`, `Stopped` and `PacketWalk`. A `job` lifecycle record adds
optional `reason` for observed blocking or termination. A restarted run uses
the existing start phase with a new identity and a predecessor link; reopening
the old job would change its terminal evidence.

| `event` | Fields and allowed values |
| --- | --- |
| `work-link` | Job reference, `relation` and `value`. Relations `source`, `output`, `run`, `claim`, `resource` and `sample` have opaque values; `file`, `track` and `segment` use nonnegative ordinals; `label` uses a valid process code. Relations `predecessor` and `envelope` use `relatedJobOwner` and `relatedJob` in place of `value`. A cross-owner `sample` names its `sampleOwner` incarnation. |
| `work-range` | Job reference, `source`, either `file` with `coordinate: file` or `piece` with `coordinate: piece`, and byte offsets `from` (inclusive), `to` (exclusive). `phase` is `demand-add`, `demand-remove`, `selected`, `deselected`, `requested`, `arrived`, `failed`, `cancelled`, `verified`, `written`, `write-failed`, `readable`, `withdrawn`, `retained` or `arrival-projected` (worker W10 file range, finite nonnegative `availableAt` Unix milliseconds, including fractions). Only worker W7 owns selected and deselected, in file coordinates. Worker W8 owns piece requests, their outcomes and verification; a retry uses a new `attempt` for the same source/range. Worker W9 owns piece writes and reports readable and withdrawn residence in piece and file coordinates; W10 residence is file-relative. Proxy input-copy residency uses separate file-range work. Use an optional `demand` for claimant-scoped edges, required for `demand-add` and `demand-remove`. |
| `work-claim` | Job reference, `claim`, `resource`, `kind` (`memory`, `slot`, `storage`), `phase` (`requested`, `granted`, `held`, `refused`, `unknown`, `reused`, `withdrawn`, `released`), `amount` and `unit` (`bytes` or `count`) when observed, and a bounded `reason` for refusal, unknown or withdrawal. A reuse shares the held claim identity. |
| `work-member` | Job reference, `resource`, `scope`, `kind` (`active` or `competing`), `phase` (`join` or `leave`). The job is the member. The resource owner uses `scope` to identify the membership to which a service sample relates. |
| `work-service` | `sample`, `resource`, `kind`, `provenance`, `sampleStart`, `sampleEnd` and optional job reference. Measured readings describe observed work and timing; derived or projected quantities keep their provenance. Include `unit`, `total`, `done`, `remaining`, `activeMs` and `blockedMs` only when supported by the sample's evidence. For a usable service reading, include `scope`, `model` (`effective` or `intrinsic`) and `calibration` (opaque evidence identifier or allowlisted source). `capacity` and `capacityUnit` are conditional on measured visibility. For output-bound service name `output`, and include `path` (`copy` or `encode`), `codec`, and `configuration` (allowlisted class or opaque handle) when known. Projected W10 availability carries the worker-local bracket and only a comparable `ageMs` as additional numeric evidence. Unavailable carries its bounded `reason` and interval and omits unknown numeric fields. Inapplicable omits numeric fields. |

`work-service.kind` identifies `download`, `storage-write`, `header-copy`,
`stretch-copy`, `packet-lock`, `packet-walk`, `packet-read`, `open`,
`processing`, `publication`, `availability` or `reconcile`. Only a measured
proxy resource-only `stretch-copy` sample calibrated as `copy-busy-period`
carries positive `periodMs` (the original sizing elapsed value) and the
exact `participantCount` (an integer from 1 to 128). Its credited work is
`unit: bytes`, finite positive and equal `total` and `done`, and zero
`remaining`; malformed readings are rejected. The sizing elapsed value is
separate from active time and the monotonic observation bracket.
A shared service sample uses one `(incarnation, sample)` identity; other jobs
refer to it with `work-link`. A replay cut uses the copy rate only when
exactly the declared distinct Header and Stretch links have authoritative
lifecycles on the same proxy incarnation and resource. A foreign reference
remains a reference but does not prove participation. The lifecycle owner
must be omitted or match the emitting incarnation. The actual start `at`
must not be after `sampleEnd`, nor a known end `at` before `sampleStart`.
Equality and an unobserved end are compatible. Links can arrive after the
sample; neither link time nor `observedAt` establishes participation.
Missing or conflicting scoped evidence makes that reading unavailable
without hiding unrelated measurements. Conflicting
authoritative readings, including at one owner sequence, never select a
numeric winner: keep only an unavailable reading when the observation
identity and bracket agree, otherwise omit the reading and report the
conflict. Exact duplicate readings contribute once.

An unavailable bracket is not a service duration. `work-link` and range,
claim and member events reference a job explicitly. Reader conflicts or
unresolved required references make the result incomplete. Conflicting
job authority excludes that job’s work and quantity assertions, irrespective
of delivery order; independent observations remain usable. Conditions that
an owner cannot observe use bounded reasons such as `unavailable`,
`device-unavailable` or `slot-unavailable`; use bounded run blocker reasons
such as `starved`, `stopped` and `paused` on the job lifecycle. No field holds
raw device data or free-form diagnostic output.

### Accounting

| Observation | Contract |
| --- | --- |
| Jobs and relationships | Scope each job by owner incarnation. Bind it to its actual source, file, output/track, run token, segment, resource and claim as applicable. Represent each consumer's attachment and each job, range or resource relation independently. Share the same job identity across revisions and outputs while the physical job persists. A new delivery attempt has its own identity under the same block range; a restart has a new run identity and an explicit predecessor where known. |
| Range and residency | Identify a half-open file-byte interval or a piece plus half-open piece-byte interval and its source. Use the existing file-to-piece projection for overlaps. Bind only through an explicit identity at a boundary. Record demand add/remove, request, arrival, verification, write result, readable and residency change at their owners. A retry is a physical attempt with a linked outcome. A resident range can outlive a demand or claim. Distinct missing useful bytes are the union of live demanded intervals less readable coverage, separate from physical bytes requested or arrived per attempt. |
| Claims and active sets | Identify a claim generation under the memory, slot or storage owner together with the resource, operation, amount and unit where observed. Record request, held, refusal, grant, shared reuse, withdrawal and release with a bounded reason where applicable. Represent each active or competing member at its change edge, under the actual resource identity. Track a held range through its references even when one owner withdraws. A refusal or unknown grant does not admit work. Admission grants are occupancy, outside throughput. |
| Work and service | Identify work kind, job, resource, output path (copy or encode), codec, selected output, hardware/configuration class, observed capacity and active/competing scope for usable service samples. Reuse authoritative marks and sampled counters. Record bytes, packets or media seconds as appropriate, active/blocked time, total/done/remaining at capture, calibration provenance and effective versus intrinsic scope. A shared service measurement has one identity even when attached to several jobs. Keep capture and service intervals on the owner clock and use the #596 age evidence for cross-owner joins. For missing device, slot, start or service visibility, record the missing fact, interval and bounded reason. |

Use bounded validation for opaque identity, ranges, units, phases and reasons.
Retain the existing byte and context limits. Represent a member or relation
on its own so the size of an active set cannot overflow a record. Use explicit
loss when required evidence cannot be retained or validated. Exclude source
addresses, raw hashes, file paths, raw peer identifiers, arbitrary error text
and credentials. Record change edges and existing scheduled samples only.
Leave forwarders and composition roots without scheduling or accounting logic.

A replay cut includes only information available at that cut. A later terminal
or sampled total can close an earlier interval in the full replay. It cannot
fill the earlier cut. Use local sequence and capture/observation time, plus
explicit dependencies or clock evidence across owners. Missing identity is
ambiguous. Missing time, service or capacity is unavailable with its reason,
not a measured zero.

### Source observation boundaries

- W7 retains each viewer's original map and associates that viewer/output
  purpose with the raw file ranges the existing segment resolution established.
  Keep this bounded sidecar separate from the packed map sent for selection.
  When only the purpose changes, the observational message does not touch the
  register, selection or application acknowledgement. An unresolved segment
  or pre-merged native demand reports a gap rather than borrowing ranges from
  a different output. A reattach after missed mutations reports loss and
  observes the library's current non-stream selection coverage, including
  each item's effective offset. Observe the native collection's changed
  file coverage when the prefix advances or the final piece retires. A clean
  no-op deselect contributes no retirement. Observe the native list when
  a selection call returns and at any synchronous request dispatched within
  the call. Report a bounded gap if the list cannot be observed, or if it
  cannot establish the requested piece at dispatch. A later observation
  cannot backdate that unavailable coverage.
- W8 records an accepted wire request once and its callback's outcome at most
  once; range and owner are kept with the attempt. A live cut can keep the
  request open, but the owning job cannot end before its outcome. A positive download hash
  check is observed where the library's successful assembly continuation calls
  the store. Its later bitfield event is not another verification.
- W9 counts the put callback separately from bytes known readable by the store.
  A first write still pending contributes no residence or evidence of active
  storage membership. Its callback reports known bytes but not active write
  duration; record the unavailable service bracket. An error reaches the
  caller unchanged, but both trace formats retain only a bounded failure
  outcome. The store's physical eviction edge reports `withdrawn` regardless of selection changes.
- W10 carries only this file's projected arrival ranges and capture revision,
  explicitly separate from download traffic. Projection age and arrival use
  the forecast lookup's worker wall clock; the capture bracket uses the worker
  monotonic clock. Fractional arrival dates are preserved. If still needed,
  an empty usable per-file forecast is unavailable over that bracket, even
  when the aggregate forecast contains dates on another file.
  No unobserved transfer duration is inferred from a statistics request.

### AC1 fixture clock order

In one producer incarnation, observation times (`observedAt ?? at`) are
nondecreasing in sequence order (`contract/actual-trace.js`,
`reconstructActualTrace`). Keep the two output jobs concurrent. Link both at
11 ms before their terminal marks at 12 ms, as specified in the
[AC1 fixture clarification](https://github.com/torrent-tv/meta/issues/598#issuecomment-8201742569).
Delivery order can still differ. Preserve the `clock-discontinuity` check.

## Owner map at b4dc46d4

The labels below are the 22 inventory rows in #598. They identify diagnostic
boundaries. Shared intervals can carry more than one label.

| Rows | Boundary and accounting |
| --- | --- |
| P6.v | `services/server/ViewerRequests.js:createOrGetSession` and its actual picture-opening request. The generic classifier in `utils/wait-trace.js:processForRequest` labels other session paths P6.v today; the actual allocation/reuse record comes from the picture-opening owner. Preserve the result of declined or obsolete requests. |
| P6.a | `services/encode/Renditions.js:#resolveAudioRenditionSession`; capture separate rendition need, early reuse and creation/failure with base, track and mode. |
| P7.v, P7.a | `services/encode/EncodeRuns.js`, around `encodeOrchestrator.reconcile()`; one reconcile job on the proxy thread, with relations for every participating picture or audio output. |
| P8.v, P8.a | `services/encode/EncodeInputs.js`, from request through attempts, waiting, reuse and material preparation for the actual output. Relate child preparation jobs and ranges to the request. |
| P11.v, P11.a | `EncodeRuns.js`, after safe closure, at each successful or failed publication for the exact output, run and segment. Publication order may differ between picture and sound. |
| F1.v, F1.a | `EncodeRuns.js` first input, from owner start through first bytes or terminal, scoped by output and run. |
| F2.v, F2.a | `EncodeRuns.js` first input through first safe closure or run end. Relate the existing encoder's production measurements to the same run. These phases may overlap other envelopes. |
| W7 | `services/viewer/PriorityOrchestrator.js` publishes the map. `services/torrent/worker/worker.js` handles PRIORITY_MAP and `services/torrent/download/SwarmSelection.js` applies selection. Use `services/torrent/demand/DemandRegister.js` and `pieces.js` for claimant ranges and projection. Keep map revision, selection and actual asks separate. |
| W8 | `services/torrent/torrent-pool.js` accepted wire request, block arrival, verification and cancellation evidence. Observe failed, retried and duplicate attempts. Private WebTorrent state stays in `services/torrent/worker/WebTorrentTailRepeatAdapter.js`. The delivery sample refers to its actual service and competing demand. |
| W9 | `services/torrent/worker/trace-piece-store-put.js` store put/callback, and worker/store readability and residence edges. A put result, verification and readability can have different times. |
| W10 | `worker.js` FILE_STATS captures its revision, file, supply and arrival evidence or pending reason. Relate the sample to its capture interval and owner age. The call elapsed time does not price download. |
| Memory | `EncodeInputs.js` and `services/encode/memory-ledger.js` reserve and release input claims; `services/storage/MachineBudget.js` owns resource-level allowances. `services/encode/EncodeOrchestrator.js` and the run owner observe known admission and run membership. Report unknown slot capacity or membership when the device does not expose it. |
| Header | `EncodeInputs.js` and `services/encode/OriginalInput.js`, from admitted copy to readable header ranges. |
| Stretch | `EncodeInputs.js` copy-service lifecycle and `services/encode/OriginalInputStore.js` shared range ownership/withdrawal. Report retained and copied portions separately. The asynchronous batch bracket does not measure active transfer or queue time. When the existing sizing reading qualifies, publish one resource-only aggregate with the policy's credited bytes and elapsed `periodMs`, independent of the monotonic observation bracket. The estimator credits only successful whole admissions. Declare the count of all distinct overlapping physical reads and link each, including failed or partial contenders, or report the aggregate unavailable when its scope is incomplete. Derive the effective rate as credited bytes divided by `periodMs`; do not infer active transfer time. |
| Open | `EncodeRuns.js` observes child creation and first safe output or terminal. That bracket carries the unavailable decoder-ready reason. Any computed opening residual is a derived duration with its calibration source, not a measured service interval. Neither the bracket nor the residual can price an exact union with copy. |
| Stopped | The run owner traces stop, pause and starvation as independent blocker lifecycles under one run, with one active membership gap for their union. `OriginalInput.js` reports each `/encode-input` read awaiting its deferred lease through the admitted run's observer without changing its clock. A requested suffix can already be resident while the lease is still pending. This is a reader wait, not a decoder-ready instant or device inactivity measurement. A successor links to an observed predecessor when identified. `services/viewer/resource-schedule.js` distinguishes effective and intrinsic service; preserve the chosen sample scope without changing the schedule. |
| PacketWalk | The packet input boundary provides a lock wait, read byte counts and packet-table coverage, including any cached packets. The asynchronous read and walk spans do not establish active processing time. |

A processing sample concerns the slice closed since its baseline, not the
whole run or its remaining work. A finite original-input stretch has a separate
instantaneous quantity of safe and remaining commanded media. A usable
effective sample names the actual commanded reference-track codec and
configuration or marks them unknown. Membership is tracked by physical run
identity at the observed edges. A competitor joining then leaving or being
replaced between the capture endpoints invalidates an exact unchanged scope,
even if both endpoints have the same output names. Keep the interval and
reason rather than publishing an effective rate under an assumed scope.
