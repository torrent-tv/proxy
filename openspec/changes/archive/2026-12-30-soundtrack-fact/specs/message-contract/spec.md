## MODIFIED Requirements

### Requirement: The facts of a viewer are described and bounded

`contract/asyncapi.json` SHALL describe, closed, the facts `file`, `seek`, `paused`, `picture`, `subtitles`, `soundtrack` and `report` of `viewer.sync`, the facts of
`viewing.sync`, and the event `link.sample`, in the forms of `openspec/changes/archive/2026-12-29-viewer-intents/design.md`, "Facts and events the contract gains". `soundtrack` SHALL be
`{ trackIndex, browserPlays }`, both required: the track's number in the proxy's inventory, from 0, and whether the viewer's browser plays that track as it is. Each list of
`report` SHALL have a largest length. `seekAnswer.reason` SHALL be one of a closed list. No fact and no event SHALL hold a number that orders
it among others.

#### Scenario: The largest report we have seen fits (AC 3.2)
- **WHEN** a report of 60 274 bytes, the largest in our logs, is written with every other fact of the store set
- **THEN** `set` returns true, and a reader gets it whole

#### Scenario: A report above a bound (AC 3.2)
- **WHEN** a report has one more sample in a list than the bound
- **THEN** `set` returns false with one line `[sync] left out type=viewer.sync fact=report reason=size`, and the report before it stays; for a list of `requestDemand` as well

#### Scenario: A field of the old form (AC 3.1)
- **WHEN** a report has `generation` or `captureRevision`
- **THEN** it is not written, and a replica that gets it is refused

#### Scenario: A soundtrack of another form (AC 3.6)
- **WHEN** `soundtrack` has no `browserPlays`, a negative `trackIndex`, or a third field
- **THEN** it is not written, and a replica that gets it is refused
