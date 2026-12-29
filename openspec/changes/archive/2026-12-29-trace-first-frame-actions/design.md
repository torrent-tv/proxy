# Evidence ownership

The shared trace is an opt-in diagnostic alongside the existing wait trace.
It is not replicated application state. Sequence numbers detect lost evidence
in one producer incarnation, not the order of any other state's changes.

- The page owns the input mark, first-frame action, original time and frame
  completion. Where confirmation comes later, the terminal record preserves
  the actual frame capture in its timestamp and records the later receipt
  separately. Its consumer and generation bind to the existing viewer.
- The proxy owns request identity, source aliases and the relation from a
  shared output job to each demand. The job follows the output owner's identity
  and file and the viewer's actual membership, never source-wide membership.
  The request and the viewer must agree;
  a data-channel claim must also belong to that connection. A closed request
  detaches its demand without cancelling another viewer's work. The existing
  generation acceptance rule allows crossed requests before seek adoption.
  Registration cannot associate a replacement viewer after a deferred upsert.
- The worker owns acquisition of a source: its pending promise is registered
  once per source. A late traced caller attaches to that operation; a retained
  result is a cache observation, not another acquisition. Both the worker
  retained result and the proxy adapter's cache report this boundary. A late
  subscription to work initially untraced explicitly reports missing evidence. Releasing a trace
  demand has no effect on the promise. Each worker incarnation gives its jobs
  a distinct namespace. An unexpected process exit leaves an incomplete
  stream and a discontinuity reported by the receiver.
- The reader joins solely by explicit identities. It rejects invalid
  fields, conflicting duplicates and dangling references; it can distinguish
  missing begin, internal sequence gap and missing end. A closed stream alone
  proves neither action completion nor a terminal shared job. Age requires
  ordered owner-local request/capture brackets and a matching receipt. A stream without a
  terminal record is incomplete.

See the field reference in docs/logs.md for names, units and conditional
presence. The job lifecycle is available for the companion producers in the
first-frame audit. A version 2 observation describes a fact without pricing it.

A terminal action outcome closes the current revision, not a retryable action
identity. A retry after failed, timeout or no-frame must explicitly use
`kind: retry` and a higher revision, with the original action and origin.
Successful, cancelled and superseded actions cannot reopen. Contradictory or
late terminal records for older revisions are invalid, and prior outcomes
remain in the replayed action evidence.
