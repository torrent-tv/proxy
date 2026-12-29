# first-frame-action-trace Specification delta

The trace names a seek by its id. Forms and moments: `openspec/changes/viewer-intents/design.md`, "The trace of the first frame".

## MODIFIED Requirements

### Requirement: Actual action evidence has stable identities and explicit loss

When wait tracing is enabled, the proxy and worker SHALL observe action
identities without using evidence to select a source, order the viewer's state
or choose when playback starts. A job identity SHALL be scoped to its owner
incarnation. The trace SHALL represent dependants independently of the job,
use owner-local monotonic capture times, and give the reader enough sequence
evidence to detect missing or conflicting records. Version 2 records SHALL
remain bounded and exclude private media addresses and arbitrary fields.

A context, an `identity` of a request and a `clock` SHALL name the seek under
which the page sent the request by its id, `seekId`, or by null when the page
had none. The proxy SHALL compare that id with the seek it has adopted for the
viewer, for equality only. Where the viewer has an adopted seek and the ids
differ, the request SHALL keep its `identity` and SHALL NOT make its action a
demand of a job. When a seek is adopted, a demand that names another seek SHALL
be detached; the job SHALL go on.

#### Scenario: Two viewers join a source acquisition

- **WHEN** two traced actions demand the same pending source acquisition
- **THEN** the worker emits one acquisition job and attaches both demands
- **AND** detaching one demand does not remove the other or cancel the acquisition.

#### Scenario: A process restarts while a source is pending

- **WHEN** its worker stops while a traced job is pending
- **THEN** the old process evidence is incomplete or interrupted
- **AND** reused local identifiers from a new worker do not refer to the old job.

#### Scenario: An invalid diagnostic context arrives

- **WHEN** a request's actual trace context is malformed or names a foreign consumer
- **THEN** the context is refused without changing the request's playback behavior.

#### Scenario: Trace stream loses a record

- **WHEN** an observation stream misses its first, middle or final sequence
- **THEN** reconstruction identifies the gap rather than reporting complete evidence.

#### Scenario: A retry retains a failed action's identity

- **WHEN** a browser retries a failed, timed-out or no-frame action
- **THEN** the same action and origin are retained, with a strictly higher revision and retry kind
- **AND** replay preserves the earlier terminal outcome and requires the new revision's own terminal outcome.
- **AND** success, cancellation or supersession cannot reopen the old action.

#### Scenario: A context of the old form (AC 3.2)

- **WHEN** a context has `generation`, has no `seekId`, or has a number as `seekId`
- **THEN** it is refused with one `loss` of reason `invalid-context`, and the request is answered as without it

#### Scenario: A request of the adopted seek (AC 3.2)

- **GIVEN** a viewer whose adopted seek is `a` and a running encode job of their output
- **WHEN** a traced request with `seekId` `a` arrives
- **THEN** its `identity` has `seekId` `a`, and its action is attached to that job

#### Scenario: A request of a seek that was left (AC 3.2)

- **GIVEN** a viewer who was at seek `a` and is at seek `b`, with an action of `b` that is a demand
- **WHEN** a request with `seekId` `a` arrives, and one with null
- **THEN** each has an `identity` with what it stated and no `loss`, neither is attached to a job, and the demand of `b` stands

#### Scenario: A request overtakes the adoption of its seek (AC 3.2)

- **GIVEN** a viewer whose adopted seek is `a`
- **WHEN** a request with `seekId` `b` for another file of the source arrives, then `b` is adopted, then a second request of `b` arrives
- **THEN** the first has its `identity` alone, the second makes its action a demand, and both are answered as without a trace

#### Scenario: A seek is left while its action runs (AC 3.2)

- **GIVEN** two viewers whose actions are attached to one running job, one of them under seek `a`
- **WHEN** seek `b` of that viewer is adopted
- **THEN** their action is detached before the encoders are planned, also from a pending acquisition in the worker; the job runs on and satisfies the other viewer's action alone
- **AND** `seekAnswer` has `adopted: true`, also when writing the trace fails

#### Scenario: No seek is adopted yet (AC 3.2)

- **GIVEN** a present viewer without an adopted seek, and a pending acquisition of their source
- **WHEN** a request with null arrives, and one of another page's action with `seekId` `a`
- **THEN** both actions are demands of it, and after the adoption of `a` both still are; after the adoption of `b` instead, that of `a` is detached

#### Scenario: Clocks of two seeks with one request name (AC 3.2)

- **WHEN** a `clock` has the page, action, revision and request of an `identity` and another `seekId`
- **THEN** the replay is incomplete with `missing-identity`; with the same `seekId`, null included, they join
