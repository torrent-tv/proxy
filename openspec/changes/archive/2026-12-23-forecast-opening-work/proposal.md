# Proposal: Forecast unfinished opening work

Issue: torrent-tv/meta#255.

The opening atom table in `docs/first-frame-wait-model.md` classifies the
operations that lead to playback and names their owners. The recovered
implementation calculates a separate opening result from explicit records,
but `ViewerRequests` has no producer for those records. The scheduler reports
an empty list as zero seconds and can give a partial list a numeric total.

## What changes

Declare the expected atoms for the original action and retain named unknowns
when evidence for them is missing. Keep the results of computable atoms so
that partial evidence can enter the existing calculation without supplying a
numeric total for the whole action.

The first proxy integration measures merging already-known source byte ranges
in `PlaybackResolution`. The specific operation is the synchronous call to
`joinedWithinPieces` for the pending segment input. The owner can count a
pending job only when its input ranges are already known and the current
playback decision actually depends on that job. Work on later segments stays
outside the opening calculation unless required by that decision. Preserve
the source, output, action and priority-map revision at the relevant owner
boundaries. Retain the current interval and clock evidence for a valid sample.
Do not infer remaining work from the time of an enclosing read or map pass.

This increment leaves connection, registration, discovery, verification and
the browser's pre-plan work unknown when their owners have not reported the
required evidence. Container reads, plan construction, uncatalogued index
work and the remainder of the map pass also remain unknown where their
current work or matching service is unavailable. External permission and
file selection remain external waits. The release description must list
the operations that still lack evidence.

## Forecast input

The pure `scheduleStartupWork(records, { expectedAtomIds })` calculation
accepts an explicit list of expected atom identifiers for an action. This
list expresses coverage, independently of the records an owner currently has.
The forecast entry point supplies this list. Existing focused scheduler
callers that pass only records continue to calculate their explicit graph,
with an empty record set treated as missing evidence rather than completion.
