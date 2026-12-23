# encode-open-measurement — delta spec (proxy)

## ADDED Requirements

### Requirement: A speed reading states whether its baseline is a closed piece

Every speed reading of an encoder run SHALL carry `fromClosedPiece`: `true`
when the film and working time it divides start at the close of an earlier
piece of the same run, `false` when its baseline is the run's start. A run's
first piece gives no reading of a picture, so every reading of a picture is
`true`; `false` is carried only by the reading of an audio-only run's first
piece, which has the run's open taken off (as changed by
`speed-readings-without-open`, torrent-tv/meta#247). The output's
speed-readings window SHALL keep it.

#### Scenario: The first piece gives no reading, the second does not span the start
- **GIVEN** a run built at 0 ms that names piece #5 (ending 4 s after its start)
  closed at 1500 ms of its own work, piece #6 (ending 4 s later) closed at
  1900 ms, and a third piece after them, each published when the next is named
  (as changed by `speed-readings-without-open`, torrent-tv/meta#247)
- **WHEN** #5 and #6 are published
- **THEN** #5, the run's first piece, gives no reading, and the reading at #6
  has `fromClosedPiece: true` and speed 10x (4 s over 0.4 s)

#### Scenario: The window keeps the statement
- **GIVEN** an output whose window has been told a reading with
  `fromClosedPiece: true`
- **WHEN** the window is read
- **THEN** that sample has `fromClosedPiece: true`

### Requirement: A run's open is computed from a speed that does not contain it

The open of a run of an original input SHALL be its time from spawn to its
first closed piece, less the input's copy waits, less that piece's film divided
by a speed taken, in this order, from: the run's own newest reading with
`fromClosedPiece: true`; else the newest reading of the output's window with
`fromClosedPiece: true`; else the host's startup speed for the output's kind
(`copySpeedX` for a copied picture, the startup benchmark prediction for a
re-encoded one). A reading with `fromClosedPiece: false` and a speed learned
from run readings (`lastAloneSpeed`) SHALL NOT be used. With no speed, no open
SHALL be noted.

#### Scenario: A one-piece run after a measured open (AC-1)
- **GIVEN** a run whose input opens in 1.0 s on a fake clock, which then names
  its only piece, 8 s of film, closed after 0.4 s more of work, and a host
  whose startup copy speed is 20x
- **WHEN** the run ends
- **THEN** the noted open is 1.0 s within the fake clock's step, and not 0

#### Scenario: A two-piece run uses its own reading between the pieces (AC-1)
- **GIVEN** a run whose input opens in 1.0 s, which closes piece #5 (4 s of
  film) at 1.4 s and piece #6 (4 s) at 1.8 s
- **WHEN** the run ends
- **THEN** the speed used is 10x from this run and the noted open is 1.0 s

#### Scenario: Another run of the output supplies the reading
- **GIVEN** a one-piece run, and the output's window holding a reading of an
  earlier run with `fromClosedPiece: true` at 12x and a newer one with
  `fromClosedPiece: false` at 3x
- **WHEN** the run ends
- **THEN** the speed used is 12x from the output

#### Scenario: No speed at all
- **GIVEN** a one-piece run, no reading with `fromClosedPiece: true` on the
  output and no startup speed
- **WHEN** the run ends
- **THEN** no open is noted and the line `open not measured (… no speed
  measured between two closed pieces and none at startup)` is logged

#### Scenario: A copied output's startup speed (AC-1)
- **GIVEN** an output that copies its picture and a host whose `copySpeedX` is 602
- **WHEN** `EncodeCost.startupSpeedForOutput` is asked for it, even with a run reading of 9.5x on it
- **THEN** the answer is 602

#### Scenario: A re-encoded output's startup speed (AC-1)
- **GIVEN** an output re-encoded to 640x360 and a host with a startup benchmark
- **WHEN** `EncodeCost.startupSpeedForOutput` is asked for it, even with a run reading on it
- **THEN** the answer is the benchmark's speed for that picture, not the run reading

#### Scenario: An unknown output has no startup speed (AC-1)
- **WHEN** `EncodeCost.startupSpeedForOutput` is asked for an address no session has
- **THEN** the answer is 0

#### Scenario: An audio-only output has no startup speed (AC-1)
- **GIVEN** an audio-only output and a host whose `copySpeedX` is 602
- **WHEN** `EncodeCost.startupSpeedForOutput` is asked for it
- **THEN** the answer is 0, so no open is noted and the earlier estimate stands

### Requirement: A non-zero open sizes a stretch past one segment

With an open above 0 and a measured copy rate, the admission SHALL size a
stretch of `rate × open` bytes and SHALL choose a stretch longer than one
segment when the file is on disk and the first two segments fit in that size.

#### Scenario: Stretch from a measured open (AC-2)
- **GIVEN** an output whose noted open is 1.5 s, a copy rate of 21480.52333583584
  bytes/ms (the census log's rate) and segments of 12989284 and 8913596 bytes
  on disk
- **WHEN** an input is taken from the first segment
- **THEN** `targetBytes` is 32220785 and the chosen end is past the first
  segment

### Requirement: The open line names its speed

The `opened in` line SHALL end its parenthesis with `speed measured by this run
between two closed pieces`, `speed of this output between two closed pieces`
or `speed of this host at startup`.

#### Scenario: Field check (AC-3)
- **GIVEN** one muted playback of a copied video track on the Home Assistant
  host
- **WHEN** its proxy log is read
- **THEN** the output's `opened in` lines read more than 0.00 s and its
  `encode input selection` lines show `"targetBytes"` above 0
