# playback-start-forecast — delta spec (proxy)

## ADDED Requirements

### Requirement: The page's evidence is matched by the address the page named

A run SHALL match everything the page states against the output the progress
request named (the address the page asks by), not against the output on the
viewer's screen (`activeOutputFor`): the buffer capture's `actionId`, the
`appendSessionId` of the page's append and fragment samples, and the output
id the page's request paths are read by (`demandOutputs[].sessionId`). A
capture whose `actionId` is not the named address SHALL be invalid with
`unknownReason` `viewer-session-replaced` (when its generation is current),
and the page's report SHALL NOT be read. Producer facts (encoder runs, speed
readings, segments, the storage key, the rate state) SHALL stay those of the
output on screen. When the named output is not the output on screen, the
`playback readiness` and `readiness parts` lines SHALL carry
`address=<named id>`; when they are the same output, neither line SHALL carry
`address=`.

#### Scenario: A viewer moved by a preset step up is read under the picture's address (AC-18)
- **GIVEN** a waiting viewer moved from the picture onto an output of the same
  height at a better speed setting, whose page reports under the picture's id
  a valid capture with buffered seconds B and its open request for the next
  fragment
- **WHEN** the viewer asks `getSessionProgress(<picture id>, consumer)`
- **THEN** the forecast's reason is not `request-demand-unavailable`,
  `inputCaptures.buffer.validity` is `valid` and `bufferedSeconds` is B

#### Scenario: A limit move and a height step are read the same way (AC-19)
- **GIVEN** the viewer of the scenario above moved instead to another bitrate
  limit of its height, or to another height
- **WHEN** the viewer asks `getSessionProgress(<picture id>, consumer)`
- **THEN** the forecast reads the page's report as above, and the page's media
  request whose path names the picture's id is placed on the output's track:
  the forecast's demand names that track for the picture's stream, with the
  fragment the page's request names, and no media request is left with no
  track (`competing-demand-size-unavailable` with track `null`)

#### Scenario: A capture under an earlier picture's address is refused (AC-20)
- **GIVEN** a moved viewer whose page reports a capture whose `actionId` is
  another address, an earlier picture's
- **WHEN** the viewer asks `getSessionProgress(<picture id>, consumer)`
- **THEN** `inputCaptures.buffer.validity` is `invalid` with `unknownReason`
  `viewer-session-replaced`, the forecast's reason is
  `request-demand-unavailable` and `bufferedSeconds` is not the reported value

#### Scenario: The readiness lines name the address only when it differs (AC-21)
- **WHEN** a run answers a moved viewer
- **THEN** its `playback readiness` and `readiness parts` lines carry
  `address=<picture id>`
- **WHEN** a run answers a viewer on the picture itself
- **THEN** neither line carries `address=`
