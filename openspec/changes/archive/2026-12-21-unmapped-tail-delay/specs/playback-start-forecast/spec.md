# playback-start-forecast — delta spec (proxy)

## ADDED Requirements

### Requirement: Remaining work without a source map is priced by density and published

When an unfinished segment after the near window has no usable source map, the forecast SHALL price the whole
remaining work of that source by the file's measured density (`fileLength / durationSeconds`) at the source's
measured rate, and SHALL publish the result as `delaySeconds` with the reason it computes for any tail. No answer
SHALL carry the reason `tail-source-addresses-unavailable` or the fields `diagnosticDelaySeconds`,
`unavailableTailSources` or `unavailableTailTracks`.

#### Scenario: An unmapped tail is priced and published (AC-1)
- **GIVEN** a film whose tail segments have no `sourceInputs` and whose source has an identity
  (`variableDensityFilm({ mapTail: false })`)
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is finite, the reason is `minimum-safe-delay` or `trajectory-safe-now`, and the value
  equals the density-priced constraint derived in the test from `docs/forecast-source-continuity.md`
- **AND** the source's one `tail` entry has `addressed: false`, `estimatedAddress: "file-density"`,
  `missingBytes > 0`, `mappedSegments: 0` and `unmappedSegments` equal to the unfinished tail segments

#### Scenario: The field film (AC-2)
- **GIVEN** a film of 3164 s with one source of `fileLength` 812 021 394 bytes, 792 segments, the near window mapped
  through 120 s and the tail unmapped, position 0, the page holding 0–19.92 s, the source at 396 856 B/s, and every
  other service (encoder, run opening, link, page processing, the page's requests) measured fast enough not to hold
  the start
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is 0 and `ready` is true (field: `diagnosticDelaySeconds` 0 at 14:04:49.866)
- **AND GIVEN** the same film with the source at 200 000 B/s
- **THEN** `delaySeconds` is finite, greater than 0 and equal to the density-priced constraint derived in the test

### Requirement: A density-priced source is one tail entry that counts its maps

A source priced by density SHALL have exactly one `tail` entry, with `addressed: false`,
`estimatedAddress: "file-density"`, `mappedSegments` (its unfinished tail segments that have a usable map) and
`unmappedSegments` (those that do not), summed over the tracks that read it; its bytes SHALL NOT also be charged as
addressed pieces. A source whose every unfinished tail segment has a usable map SHALL be scheduled by its exact
pieces, `addressed: true`.

#### Scenario: A partly mapped source stays one estimate (AC-3)
- **GIVEN** a source of which some unfinished tail segments are mapped and some are not
- **WHEN** the forecast runs
- **THEN** the source has exactly one `tail` entry, `addressed: false`, with `mappedSegments + unmappedSegments`
  equal to the unfinished tail segments, and no `addressed: true` entry for that source
- **AND GIVEN** every unfinished tail segment mapped
- **THEN** the entries of that source are `addressed: true`

### Requirement: A tail track without any source identity makes the forecast unavailable

When a track has unfinished tail segments and neither the track nor any of its tail segments names a source, the
forecast SHALL answer `ready: false`, `delaySeconds: null`, reason `source-measurement-unavailable`, with
`unavailableSource` naming the track (`trackId`), its first unfinished tail segment (`segmentIndex`) and
`phase: "tail"`.

#### Scenario: No source identity (AC-4)
- **GIVEN** `variableDensityFilm({ identifySource: false, mapTail: false })`
- **WHEN** the forecast runs
- **THEN** `delaySeconds` is null, the reason is `source-measurement-unavailable`,
  `unavailableSource.phase` is `"tail"` and `unavailableSource.trackId` is `"track-0"`

### Requirement: The storage check applies to density-priced tails

A density-priced tail's held and arriving bytes SHALL count in the stock the start must hold, and a stock larger
than `sourceStorageBytes` SHALL answer `cushion-exceeds-storage` as for a mapped tail.

#### Scenario: A density-priced tail too large for the room (AC-5)
- **GIVEN** an unmapped tail whose held-plus-arriving stock at the computed delay exceeds `sourceStorageBytes`
- **WHEN** the forecast runs
- **THEN** the reason is `cushion-exceeds-storage` with `cushionBytes` and `storageBytes`

### Requirement: The readiness line is written when a source's pricing changes

The `playback readiness` log line SHALL also be written when the set of sources priced by density
(`addressed: false`) in a freshly computed answer differs from that of the last fresh answer for the viewer. An
answer served from the kept result SHALL NOT change that set. A newly resolved tail map SHALL end a kept result,
so the next request computes afresh.

#### Scenario: Live path, kept result and log edge (AC-6)
- **GIVEN** the live `ViewerRequests` path (`waitingViewerScene`) with the map of piece 34 of a 40-piece film
  missing (`pieces: 40`, `missingMapAt: 34`, a tail segment: segment 4 lies inside the 120 s near window) and a captured logger
- **WHEN** the viewer asks
- **THEN** `playbackReadiness.delaySeconds` is finite, the answer has no `tail` key, and the `playback readiness`
  line's `tail` entry for `torrent:abc:0` is `addressed: false` with `unmappedSegments` 1
- **AND WHEN** the answer's wait is positive and the viewer asks again with nothing changed
- **THEN** the answer is served from the kept result (`stored` present) and no new `playback readiness` line is
  written
- **AND WHEN** the map of piece 34 resolves and the viewer asks again
- **THEN** the forecast is computed afresh, exactly one new `playback readiness` line is written, and its `tail`
  entry for `torrent:abc:0` is `addressed: true`
