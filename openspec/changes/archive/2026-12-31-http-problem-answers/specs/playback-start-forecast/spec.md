## MODIFIED Requirements

### Requirement: A wait whose start stock does not fit the room is refused as no-capacity

A progress request that is answered from a forecast whose finding is that the stock the start needs exceeds the room SHALL be answered with the
existing refusal: status `409`, the problem `no-capacity` with `detail`, `reason` and `figures: null`, with no `playbackReadiness`, no number but `status` and the year in `type`, and no
word of storage, disk, room, stock or space, `reason` saying only that the film downloads slower than it plays. This holds for every wait that
asks (start, seek hold, stall wait, reconnect probe) of a viewer the proxy holds. A request that names no viewer has no link reading, so
its forecast ends at `link-rate-unavailable` before the stock is compared (`playback-readiness.js:477`); it finds no stock, so it SHALL NOT be refused.
A request answered without a forecast (the stub of a viewer that is not waiting) SHALL NOT be refused. The proxy SHALL NOT let the viewer go at the refusal: its output, its stock reserve and its
run state stay until the page's release or the closing of its connection. No result SHALL be kept for the finding, and no refusal SHALL authorise
playback. No answer SHALL carry the reason `download-slower-than-playback`.

#### Scenario: A waiting viewer and a stock that does not fit

- **GIVEN** a waiting viewer and a film whose stock C exceeds the room S - R
- **WHEN** a progress request of the viewer is answered
- **THEN** the answer is `409` with the problem `no-capacity`, `figures: null`, a `reason` and a `detail` free of numbers and of the words above
- **AND** the viewer still watches the output, `PlaybackStorageDemand.bytes()` still holds C for it, and the release route has not been called

#### Scenario: The same finding on every request

- **WHEN** the next request of the same wait meets the same finding
- **THEN** it is refused again, no result is kept and none is served

#### Scenario: A viewer that is not waiting

- **GIVEN** a viewer that reports it is playing, or paused
- **WHEN** a progress request is answered
- **THEN** the answer is the stub of the phase rule, not the refusal

#### Scenario: A viewer that stalls while it plays

- **GIVEN** a viewer that was playing and now reports `waiting`
- **WHEN** the forecast finds the stock not fitting
- **THEN** the answer is the refusal, and the output it plays from is still served
