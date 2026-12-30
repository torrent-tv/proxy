# Delivery evidence design

## Decision · 30 December 2026

Use small scoped records in the existing version 2 actual stream and an offline
delivery reducer. The authoritative schemas, row vocabulary and cross-owner
coordinates are defined by [the shared delivery observation dictionary](https://github.com/torrent-tv/meta/issues/600#issuecomment-8228281918). See [the delivery owner map and acceptance plan](https://github.com/torrent-tv/meta/issues/600#issuecomment-8228281351). Current production ownership is stated here so no stage requires agent research reports.

The proxy records the exact accepted request, allocation/reuse and currently
adopted seek at the route/viewer/output owners. Rendered media/master lists
name a build versus a retained result or capability check. File serving
distinguishes the mapped audio/picture output lifetime, a real production hold,
local locate/read/format transformation, HTTP boundaries and body readiness.
An admitted allocation reads existing current soundtrack ownership, not the
output's routing flag alone. An unknown or incomplete cached inventory cannot
prove absence. A generic change may trigger a re-read, but only the actual
publication of the bytes used can establish that publication as the wake's
predecessor. For first-piece init, the serving owner compares the current store
publication identity with the provenance of the header it actually used. Do
not read a second time for diagnostics. In-process and loopback serving are
different paths and neither is native media transport. The enclosing HTTP
terminal describes the outcome; local EOF owns the coincident measured interval.

Application frame counter, actual browser receive, accepted payload, library
backlog and native aggregate traffic are distinct. Use exact scope, native wire
request and actual connection/lane incarnations. Capture old request traffic
after abandonment without satisfying a retry. An ordinary binary dispatch
and its successful return use the same operation with exact encoded size
and sampled cumulative binary counters. The response header has a separate
control counter epoch; the done marker has its own dispatch and terminal
edges. The viewer store observes the actual report value from the authenticated
replica envelope. Only an authenticated native lane with its own actual
opt-in for the replica owner's current adopted seek and store may observe
reports. The owner checks that lifetime again after applying any seek in
the same packed message and before emitting a report observation. A retired
lane or replaced seek/store cannot borrow another lane's opt-in.
The report and demand owners say separately what they used.
Do not inherit a viewing scope from an unrelated HTTP request or fabricate a
per-report HTTP response or second accounting of the packed message. Each inter-lane relation
needs actual association ownership. There is no per-request native air-time
claim. The lookup model can be implemented with bounded diagnostic
handles/counters on existing scope and callback ports, not a second viewer
ledger. No records when tracing is off, no scheduled samples solely for trace,
no changes to routing or backpressure.

Implement validation in contract/delivery-trace.js under actual-trace.js and
exports, and pure contract/delivery-trace-replay.js with the paired-log entry
point scripts/replay-delivery-trace.mjs. Preserve early opening and shared work
replays. Validate sequence, causality, owner and identity. Select a browser cut
and independent causal prefixes/admissible brackets for remote evidence, never
subtract clocks or use a later callback to fix an earlier cut. Quantities and
gaps are typed and emitted separately for demand, local work, physical
handoffs/receipt, page processing, and contention. Use tests and docs/logs.md;
ship proxy and contract, then normal add-on/dependent browser release. The
server change and its pinned vendor dependency form the matching half.
