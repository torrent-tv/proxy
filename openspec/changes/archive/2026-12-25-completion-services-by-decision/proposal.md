# Proposal: A service counts for the completion only when it begins before the link's last choice

Issue: torrent-tv/meta#263. Corrects `archive/2026-12-25-joint-service-observations` ("the archived design" below).

## Why

The support of the first required fragments' completion gives a number only when every service the completion rests on
was observed. The released list of those services is wrong in both directions.

1. It names what cannot matter. In the field runs of 2026-12-25 (proxy 2.111.0) none of 36 `completion support` lines
   had a scenario. In 7 of the 28 that were no immediate completion the first required fragments were already made or
   held, and the refusal named encoders, openings, copies and plans of other work, which could no longer delay them.
2. It leaves out what can matter. A planned arrival is named by its planned time. Bytes can come earlier than planned,
   start other work beside the encoder of a first required fragment and so delay it, while the plan is not named.

## What changes

1. Encoder intervals, run openings, input copies and downloads are named when they begin before the link's last choice
   up to the last first required fragment, not before that fragment enters the page.
2. A planned arrival is named from the moment the schedule first asks whether bytes that wait for a plan are here.
3. The page's processing and the link's delivery are named as before.

## Impact

- Capability `playback-readiness`: two requirements modified. - Code: `services/viewer/link-schedule.js`,
`services/viewer/playback-readiness.js`; the header comment of `services/viewer/completion-support.js`. - Docs:
`docs/playback-start-forecast.md`, "Joint service observations". - `ready`, `delaySeconds`, `reason` and
`firstRequiredSegmentsSeconds` are computed as before. No change of the contract with the page, of the `completion
support` line's format, of the server, the add-on or infra.
