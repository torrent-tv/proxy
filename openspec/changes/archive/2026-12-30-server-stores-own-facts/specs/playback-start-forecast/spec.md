## MODIFIED Requirements

### Requirement: No figure of the proxy's room leaves the proxy

"Room" is what the proxy may keep pieces in under its limits minus what other viewers' starts require (`sourceStorageBytes`). No answer or
message the proxy sends to the page or to the server SHALL carry `storageBytes`, `sourceStorageBytes`, `cushionBytes`, the byte figures of the
forecast's `tail` stock, or any number derived from the room, whatever the reason of the forecast; none SHALL carry the reason
`cushion-exceeds-storage` or a word of storage, disk, room, stock or space about the room. The forecast SHALL still compute with the figures and
keep its own reason, and the proxy's own log MAY print them.

#### Scenario: A normal answer

- **GIVEN** a machine budget whose room is S and another output's stock reserve is R
- **WHEN** a progress request is answered
- **THEN** no key of `playbackReadiness`, at any depth, is named `storageBytes`, `sourceStorageBytes`, `cushionBytes`, `tail`, `freeBytes` or
  `capacityBytes`, and the serialised answer contains none of the numbers S, S - R, R

#### Scenario: The start stock does not fit the room

- **GIVEN** a film whose forecast stock C exceeds S - R, and a viewer that is waiting
- **WHEN** a progress request is answered
- **THEN** the answer is the refusal of the next requirement, with no key named as above, no value `cushion-exceeds-storage`, and none of S,
  S - R, R, C
- **AND** the forecast function itself still returns `cushion-exceeds-storage` (the proxy's own decision and log are unchanged)
- **AND** `PlaybackStorageDemand.bytes()` holds C for the viewer, as before

#### Scenario: Other messages

- **WHEN** the fact `state`, the `409` refusals, `/health` and the `advice` fact are built
- **THEN** none has a key named as above and none contains S, S - R, R
