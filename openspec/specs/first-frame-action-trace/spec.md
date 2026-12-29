# first-frame-action-trace Specification

## Purpose

Identify and reconstruct action and job evidence across the page, proxy and worker.

## Requirements

### Requirement: Actual action evidence has stable identities and explicit loss

When wait tracing is enabled, the proxy and worker SHALL observe action
identities without using evidence to select a source, order the viewer's state
or choose when playback starts. A job identity SHALL be scoped to its owner
incarnation. The trace SHALL represent dependants independently of the job,
use owner-local monotonic capture times, and give the reader enough sequence
evidence to detect missing or conflicting records. Version 2 records SHALL
remain bounded and exclude private media addresses and arbitrary fields.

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
