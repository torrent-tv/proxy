# Keep opening-work scheduling independent of its operation owners (torrent-tv/meta#255)

## Why

The opening-work scheduler reconstructs the identity and compatibility rules
of P4.1 (source range merging), then selects a different rate-consistency
identity for that operation. The range-merge owner already owns the live work,
exact raw extent array, piece length and measured service. A new measured
operation should not require new domain-specific logic in the scheduler.

The successful Home Assistant measurement of proxy 2.108.70 established a
numeric pending P4.1 atom of 0.000504623 seconds, based on a distinct prior
operation's 3,963.354821 input ranges/second. It did not establish the full
opening time. Preserve that result and how it was obtained.

## What

Define one value-only work-record contract: the operation owner establishes
current work identity, compatibility and measurement identity; the scheduler
validates that contract, schedules dependencies and serial lanes, and reports
unknown work. Opening atom coverage belongs to the readiness calculation.
The progress route asks the range-merge owner for the required input record,
including its unknown representation when no live record is available. The
owner edge still reports only actual pending work, before the merge.

Keep the existing first-segment gate, map and wait currency, pinned inputs,
owner clock measurements, diagnostic provenance, independent unknown inputs
and the existing readiness and displayed ETA semantics. No new operation
coverage, timing adjustment, or extra work is introduced.
