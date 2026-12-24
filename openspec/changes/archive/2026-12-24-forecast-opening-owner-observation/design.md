# Design

The priority orchestrator identifies the current opening's first segment
from the selected output's published grid and exact viewer position. It
carries that index with the existing action identity, and checks that the
position still names that piece when the owner observes it. Broad playback
zones are not opening requirements for this observation.

At `PlaybackResolution`'s actual conversion edge, the synchronous merge
has not started. The turn pins its exact raw range array; when an asynchronous
read has just returned, its result is now known, not a future cache lookup.
For each current opening action whose first segment is this zone, the owner
calls `startupWorkOf` with the action and current source/output identity.
Unknown/incompatible rate evidence remains unknown. No observer is called
for cache hits, empty arrays or withdrawn work. The sample timing starts
only after the observation, so logging is not part of merge service.

The composition supplies an observer which calls the same
`forecastOpeningWork` used by progress responses and emits a separate
`[opening-work-pending]` diagnostic containing the scheduler result, current
observation identities and prior capture provenance, resolution ID and owner
clock time. Distinct actions are scheduled separately. This event describes
only the observed operation, not a complete snapshot of the viewer's opening.
No pending history is retained, no response is manufactured, and full
opening coverage is still unknown.
