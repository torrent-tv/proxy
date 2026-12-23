# playback-start-forecast — delta spec (proxy)

## ADDED Requirements

### Requirement: A speed reading covers only working time without the run's open

A speed reading of an encoder run SHALL cover only working time that holds no
run open. A reading between two closed pieces of one run holds none. The first
piece of a run (the piece whose baseline is the run's start) SHALL give no
reading when the output is a picture, because the run's open is derived from
that piece. For an audio-only output it SHALL give a reading with the run's open
taken off, where that open is the host's audio reading of the codec and
operation (`startupSeconds`, the open the forecast adds for it): with that open
`o` and working time `w > o`, the reading is the film of the piece over `w - o`,
with `fromClosedPiece: false` and `openTakenOffSeconds: o`. With no such open, or
with `w <= o`, an audio-only first piece gives no reading. The run SHALL keep no
`speedReading` and SHALL NOT call `onSpeedMeasured` for a first piece that gives
none. The forecast, the learned costs (`EncodeCost.learnFrom`) and the output's
latest speed reading SHALL read only these readings.

#### Scenario: A picture's first piece gives no reading, the second gives one (AC-11)
- **GIVEN** an `EncodeRun` of a picture output, #0..#1 with a fake process and
  clock, whose pieces are 4 s of film, that names #0 closed at 3.750 s of its own
  work and #1 at 5.750 s
- **WHEN** each is named closed
- **THEN** after #0 `speedReading` is null and nobody was told a speed; after
  #1 `onSpeedMeasured` has been called once, for #1, with speed 2.00 (4 s of film
  over 2.000 s)

#### Scenario: The readers see open-free readings only (AC-12)
- **GIVEN** the run of the previous scenario, in the output's runs
- **WHEN** #0 and then #1 are named closed
- **THEN** `EncodeCost.latestSpeedReadingOf` is null after #0 and 2.00 after
  #1, `learnFrom` writes no `decodes at` and no `prediction` line for #0, and
  `openSpeedOf` of the run returns 2.00 with source `run`

#### Scenario: An audio first piece keeps a reading with the open taken off (AC-13)
- **GIVEN** an audio-only `mp3` copy output, a host audio reading of `mp3->copy`
  with `startupSeconds` 0.152, and a one-piece run that names #0 (4.000 s of film)
  closed at 0.281 s of its own work
- **WHEN** #0 is published
- **THEN** the run gives one reading of 31.01x (4.000 over 0.129 s) with
  `openTakenOffSeconds` 0.152 and `fromClosedPiece: false`; `learnFrom` files it
  as the audio cost; and the start forecast of a scene with that output has a
  finite `delaySeconds`

#### Scenario: An audio first piece with no working time after the open gives none (AC-13)
- **GIVEN** the same run with #0 closed at 0.152 s
- **WHEN** #0 is published
- **THEN** it gives no reading and logs the picture's first-piece line

#### Scenario: Without an audio reading the audio first piece gives none (AC-13)
- **GIVEN** a host with no audio reading for the codec
- **WHEN** the one-piece run's #0 is published
- **THEN** it gives no reading, logs the picture's first-piece line, and the
  forecast answers `run-open-unavailable`, as before this change

#### Scenario: A picture output of one-piece runs keeps a rate (AC-13)
- **GIVEN** an encoded picture output whose runs make one piece each, on a host
  with a startup calibration
- **WHEN** the forecast reads the rate of the output
- **THEN** the output has no speed reading, `trackRateReadings` returns the
  summary of its predicted speed, else of its projected speed, and the start
  forecast has a finite `delaySeconds`

#### Scenario: A first piece with no known end leaves the baseline at the start (AC-15)
- **GIVEN** a picture run whose #0 has no known end and whose #1 and #2 close at
  5.750 s and 7.750 s of its own work
- **WHEN** each is named closed
- **THEN** #0 gives no reading and no first-piece line; #1, whose baseline is
  still the run's start, is the first piece: no reading and the first-piece line;
  #2 gives 2.00

#### Scenario: A first piece with no working time leaves the baseline at the start (AC-15)
- **GIVEN** a picture run whose #0 closes with no working time since its start
- **WHEN** #0 and the next piece are named closed
- **THEN** #0 gives no reading and no first-piece line, and the next piece is the
  run's first piece

#### Scenario: A piece published when the next is named is dated by its close
- **GIVEN** a run whose pieces are published when the next one is named, that
  named #4, #5 and #6 closed at 2.0 s, 3.0 s and 4.5 s of its own work
- **WHEN** #6 is named, which publishes #5
- **THEN** the reading is the film between the ends of #4 and #5 over the 1.0 s
  between their closes, dated at the close of #5

### Requirement: The first piece of a run is logged with what it holds

Each run SHALL log once, at its first piece that gives a measurable interval:
for a picture, or for an audio-only first piece that gives no reading,
`encode-run #<from>..#<to> on <address>: first piece after <s>s of its own work,
the run's open included; <s>s of film; <s>s waiting for input or stopped left
out`; for an audio-only first piece that gives a reading,
`encode-run #<from>..#<to> on <address>: first piece <x>x — <s>s of film over
<w>s of its own work less the run's open of <o>s; <s>s waiting for input or
stopped left out`. No line of a run SHALL call a first piece a `speed reading`.

#### Scenario: The line is said once (AC-11)
- **GIVEN** a run that publishes three pieces
- **WHEN** each is published
- **THEN** the line is logged once, for the first piece, and the readings are
  those of the second and third

### Requirement: A first piece's close marks the running set

`EncodeRuns` SHALL record the set of running outputs at the close of every first
piece, also when it gives no reading, so that the scope of the next reading (the
outputs running when it was taken, or none when that set changed since the run's
previous mark) is compared from the close it is measured from.

#### Scenario: The second piece's reading states a set
- **GIVEN** a run built by `EncodeRuns` that closes two pieces while no output
  starts or stops
- **WHEN** the second piece is published
- **THEN** its reading carries the set of running outputs, not none
