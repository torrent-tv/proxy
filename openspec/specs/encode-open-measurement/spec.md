# encode-open-measurement Specification

## Purpose
TBD - created by archiving change unmapped-tail-delay. Update Purpose after archive.

## Requirements

### Requirement: The open of an audio-only output is the startup reading of its codec

The open of a run of an audio-only output SHALL be the `startupSeconds` of the reading of its codec and operation
(`copy`, or `aac` when its sound is transcoded). With no such reading the open SHALL be unknown (null), never 0, and
the forecast SHALL answer `run-open-unavailable`.

#### Scenario: Unknown until the measurement ends (AC-10)
- **GIVEN** an audio-only output with codec `wmapro` and operation `aac`, a host whose packaged readings are of other
  codecs only, a fake ffmpeg runner and clock, and the measurement process of its first packet-fed run still running
- **WHEN** the open of the output is asked, and the forecast runs
- **THEN** the open is null and the reason is `run-open-unavailable`

#### Scenario: A failed measurement leaves the open unknown (AC-10)
- **GIVEN** the same output, and the measurement process exiting with code 1
- **WHEN** the open of the output is asked afterwards
- **THEN** there is no reading, the open is null, the reason stays `run-open-unavailable`, and exactly one warn line
  names the codec and operation

#### Scenario: A packaged codec is not measured (AC-10)
- **GIVEN** an audio-only output with codec `aac` and operation `aac` and a packaged reading for it
- **WHEN** its first packet-fed run is spawned
- **THEN** no measurement process is spawned and the open is the packaged reading's `startupSeconds`

### Requirement: One owner holds every audio reading of the host

Every audio reading of the host, packaged or measured on an opened file, SHALL have one owner, and the open, the
initial speed and the initial bitrate of an audio output SHALL all be read from it.

#### Scenario: A measured reading reaches every reader (AC-10)
- **GIVEN** the output of the first scenario and its measurement process, which prints `out_time_us=4000000` and
  `bench: ... rtime=0.050s` and exits with code 0 at 450 ms on the fake clock
- **WHEN** the measurement ends
- **THEN** the reading of (`wmapro`, `aac`) has `startupSeconds` equal to 0.450 less 0.051 (the printed `rtime` plus
  its decimal resolution), the open of the output is that value, and the forecast of the output has a finite
  `delaySeconds` and no `run-open-unavailable`
- **AND** `audioReadingFor` called with the output's codec, transcode, channels and sampling frequency returns the
  reading with the basis `measured-reference`

### Requirement: A missing reading is measured on the opened file

When an audio-only output needs the reading of a codec and operation that no reading has and none is being measured,
the proxy SHALL write the first admitted input of one of its packet-fed runs to one ffmpeg `-benchmark` run
(`-f matroska -i pipe:0`, the output's operation, the arguments and the `startupSeconds = elapsed - processingSeconds`
of the packaged-sample measurement) and SHALL keep its reading in memory for the rest of the proxy process.

#### Scenario: The measurement is one process fed the run's input (AC-10)
- **GIVEN** the output and host of the first scenario, and an admitted input of bytes B for its first run
- **WHEN** the run is spawned
- **THEN** exactly one measurement process runs, its arguments contain `-f matroska`, `-i pipe:0`, `-benchmark` and
  `-c:a aac`, and its stdin receives exactly B, the bytes the run's own stdin receives

#### Scenario: One measurement per codec and operation (AC-10)
- **GIVEN** the reading of (`wmapro`, `aac`) measured, or its measurement running
- **WHEN** a second output, or a second run of the same output, of the same codec and operation is spawned
- **THEN** no second measurement process is spawned

### Requirement: A measurement is held to one attempt per codec and operation

A failed measurement SHALL be final for its codec and operation in the proxy process, and the input it reads SHALL
stay held until both the run and the measurement have written it.

#### Scenario: A failure is not repeated (AC-10)
- **GIVEN** a measurement of (`wmapro`, `aac`) that exited with code 1
- **WHEN** a later run of the same codec and operation is spawned
- **THEN** no measurement process is spawned and no second warn line is written

### Requirement: The start summary lists each packaged reading's startup

The start summary line `audio calibration: <N> short packaged-sample measurements in <T>s` SHALL also list each
reading as `<codec>-><operation> <startupSeconds>s`, in seconds to three decimals.

#### Scenario: The summary lists the startups (AC-12)
- **GIVEN** a captured logger and a packaged measurement with two readings
- **WHEN** `benchmarkAudio` ends
- **THEN** the summary line lists both as `<codec>-><operation> <startupSeconds>s`

### Requirement: A measurement on an opened file is logged

A reading measured on an opened file SHALL be logged once, at info, as `audio calibration: <codec>-><operation>
measured on the opened file "<name>" piece #<n>: startup <s>s, speed <x>x` (seconds to three decimals, speed to one);
a failed measurement once, at warn, as `audio calibration: <codec>-><operation> could not be measured on the opened
file "<name>" piece #<n>: <reason>`.

#### Scenario: The lines of a measurement and of a failure (AC-12)
- **GIVEN** a captured logger, the measurement of the output of the first scenario, then a second output of another
  codec whose measurement exits with code 1
- **WHEN** both finish
- **THEN** the logger holds one info line `audio calibration: wmapro->aac measured on the opened file "<name>" piece
  #<n>: startup 0.399s, speed 78.4x` (speed is the 4 s of `out_time_us` over `processingSeconds` 0.051)
- **AND** one warn line `audio calibration: <codec>->aac could not be measured on the opened file "<name>" piece
  #<n>: <reason>`, whose reason names the exit code
