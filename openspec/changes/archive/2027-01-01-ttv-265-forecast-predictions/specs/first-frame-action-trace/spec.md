## ADDED Requirements

### Requirement: Preserve immutable operation prediction cuts and exact actual outcome association

Each prediction snapshot SHALL retain an exact action, revision, owner clock and capture identity, and the original attempt where available; each relevant computed operation SHALL retain its known predecessors, resource, remaining workload and compatible service, and projected completion. Unknown or unjoinable facts SHALL be explicit. The bounded serializable records SHALL not alter playback or forecast decisions or expose source identifiers or unbounded objects.

#### Scenario: An actual prerequisite finishes later than predicted
- **WHEN** a saved prediction names a valid exact predecessor and target operation and the actual owner records arrive
- **THEN** the offline report SHALL join only the exact actual identities and distinguish the local error from inherited delay using the original captured service model and observed prerequisite/resource availability
- **AND** missing or ambiguous identity, clock or schedule evidence SHALL not be resolved by time proximity, and SHALL retain an unavailable or unallocated result.

#### Scenario: A continuation reuses a prediction or ends without a frame
- **WHEN** polling retains the same result, a later snapshot supersedes it, or a wait is cancelled, failed, unavailable, censored or ends without a moving frame
- **THEN** the report SHALL preserve the original capture and each outcome, without counting duplicate polls as new completed work or inserting later facts into an earlier prediction.

#### Scenario: A cut is too large or contains unidentified input
- **WHEN** a prediction cannot fit the configured field or record bounds, or an atom has an unknown input or no exact actual identity
- **THEN** evidence SHALL carry explicit loss, unavailable or incomplete status; it SHALL not silently truncate required fields, guess work or completion, or copy raw values.

#### Scenario: An exactly attached demand detaches while the shared operation succeeds
- **WHEN** a native operation ends successfully but one independently admitted demand's exact link detaches
- **THEN** replay SHALL retain that demand as matched and cancelled, without a positive completion mark or attributable service error
- **AND** each satisfied demand SHALL retain its own success and share the distinct physical execution; without the demand's terminal link no detachment or satisfaction is inferred.

#### Scenario: An otherwise known forecast exceeds the observation cap
- **WHEN** the original result cannot be enumerated as a bounded prediction transaction
- **THEN** the producer SHALL retain its original scope, clock, cut and applicable result identity in an unknown begin with `reason:overflow` and `atoms:0`, emit scoped overflow loss and seal it incomplete
- **AND** no new forecast calculation, fabricated atom or complete empty cut SHALL be produced.

#### Scenario: An in-flight result has not published its original cut
- **WHEN** a scoped running reply references an ongoing calculation and a unique original continuity cut later arrives
- **THEN** replay SHALL resolve the reference to that original without changing its capture or creating work
- **AND** a retained reply SHALL still require an already-existing earlier original; the unique valid admitted begin SHALL preserve result identity even when its atom transaction is incomplete, without upgrading completeness or scoring unknown atoms. Missing, conflicting or unadmitted origins SHALL remain unresolved.

#### Scenario: Equal native marks do not establish causal completion
- **WHEN** exact native opening or job records have equal marks but contradictory producer sequence
- **THEN** positive opening completion SHALL require attach, bind, successful end and satisfy in that order; positive job completion SHALL require attach before end and end before satisfy, with bind before end; an omitted native dependency relation SHALL be admissible, but an explicitly incompatible relation SHALL NOT prove a demand
- **AND** an early exact opening detach SHALL retain cancellation rather than successful completion.

#### Scenario: A prerequisite or handoff does not prove the claimed readiness
- **WHEN** the required prerequisite’s exact demand satisfaction or held mark comes after the dependent’s evidenced start or finish, including contradictory same-mark sequence (physical end alone is not demand availability)
- **THEN** replay SHALL preserve any comparable total error without inherited/local allocation or earliest-local attribution
- **AND** a native delivery handoff SHALL prove the applicable owner roles, phase, kind, direction, traffic and outcome rather than accept matching keys alone; a failed root SHALL NOT prove success.

#### Scenario: An exact whole-body native transfer includes independent transport telemetry
- **WHEN** a valid native RTC acceptance has a uniquely evidenced peer final dispatch and receipt, successful header/status and matching body/counter evidence
- **THEN** replay SHALL validate the exact applicable transfer owner/op; independent same-wire reader-wait and backpressure/low-water operations SHALL NOT turn that transfer into another sender or change its result
- **AND** competing native sends, a generic or partial receipt, an absent peer or contradicted final SHALL NOT prove completion. Match the unique endpoints by shared typed scope, request, wire, traffic and native roles, keeping association, lane and operation identity local to each owner; distinct local aliases across owners are valid. A contradictory lane or association claim within one local operation SHALL remain `ambiguous`, unscored and without an actual key or outcome. The physical key counts one operation, while the atom's delivery key also retains exact terminal phase and sequence.

#### Scenario: The semantic loader does not repeat native transfer fields
- **WHEN** its `body-validated/end` has the exact local operation, scope, request, wire, association, lane and body size but no optional traffic, direction or predecessor
- **THEN** replay SHALL join only the unique earlier independently proven Drain acceptance, preserving the semantic terminal mark and native fields
- **AND** explicit incompatible fields or references, competing acceptance, absent native final proof or mismatched body size SHALL NOT prove completion.

#### Scenario: Direct HTTP has independent enclosing and EOF operations
- **WHEN** the saved non-RTC receipt has an exact successful local EOF pointer with matching status and byte size
- **THEN** replay SHALL require the unique earlier direct HTTP begin under the same owner, request and typed scope, without requiring the begin's operation alias to equal the EOF's
- **AND** unproved size, missing or ambiguous begin, contradictory order, or mismatched status or bytes SHALL remain unmapped, without inventing evidence.

#### Scenario: Explicit evidence contradicts an otherwise proven native handoff
- **WHEN** an applicable exact RTC intake carries an optional pointer, an exact direct HTTP envelope records a terminal status, or a failed final/discard belongs to the selected native sender operation
- **THEN** an intake pointer SHALL agree with the selected browser dispatch and any recorded envelope terminal status SHALL agree with the exact EOF/receipt; a same-owner/op failed final/discard SHALL remain disqualifying even if its traffic differs from the selected wire bucket
- **AND** genuinely omitted optional native fields SHALL NOT be invented or required in place of independently established proof; independent reader waits and backpressure/low-water operations SHALL NOT be treated as rival senders.

#### Scenario: A different seek or consumer ends without a frame
- **WHEN** a disposition explicitly belongs to a different seek or consumer
- **THEN** it SHALL NOT cancel the selected cut or contradict its exact confirmed frame
- **AND** missing or ambiguous applicable disposition custody SHALL remain censored/unavailable.

#### Scenario: Multiple scoped cuts share an action’s observation history
- **WHEN** missing optional browser custody would choose between competing or disputed typed request claims, or an opening witness lacks its own exact admitted consumer and seek
- **THEN** replay SHALL retain the outcome as censored/unavailable rather than select a frame or cancellation by the unrelated prediction request
- **AND** a legitimately unambiguous owner/action lifecycle may remain admissible; compatible scope evidence SHALL be indexed or aggregated without rescanning the action’s observations per cut within the existing input limits. Canonical frames SHALL use the separate owner/action/revision/confirmation-sequence key; native operation physical keys SHALL remain four members.

#### Scenario: A scoped selection encounters conflicting begin claims
- **WHEN** any individually validated begin claim of a conflicted cut matches the selector, including a disputed sequence alternative
- **THEN** the report SHALL retain the conflict without choosing any contradictory header as admitted evidence; unrelated or invalid claims SHALL NOT select it.

#### Scenario: A service sample was looked up before the capture
- **WHEN** the native Merge's optional age describes an earlier lookup rather than the actual prediction cut
- **THEN** the publisher SHALL retain the evidenced original sample identity, marks and compatible duration/rate without that stale optional age
- **AND** replay SHALL leave a comparable total unallocated when the native lane grant is missing.

The four additive version 2 events (`prediction-cut`, `prediction-atom`,
`prediction-bind`, `prediction-reference`), their closed grammar and replay output
are specified in the [prediction trace reference](../../../../../../docs/forecast-prediction-trace.md).
A successful synchronous submission acknowledgement for these events is not a
proof of durable delivery. Replay SHALL independently recognize loss and gaps.
