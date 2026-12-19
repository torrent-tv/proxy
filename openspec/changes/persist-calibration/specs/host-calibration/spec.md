# host-calibration — delta spec (proxy)

Owner's rule, 2026-12-19 (verbatim): «можно просто хранить результату
калибровки с точным идентификатором позволяющим понять конкретную версию
прокси и таймштамп». Together with «калибровка должна сохраняться между
запусками» and «я бы все равно хотел запускать ее после обновления прокси».

Terms: a section is one kept measurement, `decodeCost` or
`calibration:<kind>`; a record is one stored result of a section; the build is
the proxy's package version; the parts are the fingerprint parts of the
section (`design.md` section 4). `HostCalibrationStore` is the store;
`RECORDS_KEPT` is its named constant for how many records a section keeps.

## ADDED Requirements

### Requirement: The decode cost model and each encoder's calibration are kept as records

After a start has measured the decode cost model, or the calibration of an
encoder kind, completely, the proxy SHALL append a record to the section's list
in `host-calibration.json` of the state directory. A record SHALL hold the
results, the proxy version, the measurement time in milliseconds since the
epoch, the measurement's duration in seconds and the parts of the section. The
proxy SHALL NOT keep the contention, copy speed, audio, start and stop, tone-map
or encoder-detection results, and SHALL run them on every start.

#### Scenario: A calibrated start leaves records (AC-1)
- **GIVEN** an empty state directory, proxy version `2.108.16`, software
  encoder, fake measurements that return complete results
- **WHEN** `measureHost` runs
- **THEN** `host-calibration.json` parses, has sections `decodeCost` and
  `calibration:software` with one record each, and each record has
  `proxyVersion` `2.108.16`, a finite `measuredAt` equal to the clock's now, a
  finite `measuredSeconds`, `parts` and `results`

#### Scenario: Raw readings are not kept (AC-1)
- **WHEN** the file of the scenario above is read
- **THEN** it has no section for contention, copy speed, audio, start and stop
  or tone-mapping

### Requirement: A record is reused on the same build and the same host

A start SHALL NOT run the decode benchmark or a calibration of a kind when the
section holds a record whose `proxyVersion` equals the running version and
whose `parts` equal the host's parts for that section now. It SHALL use the
newest such record's results as the measurement's result, and the values it
returns SHALL equal those a measurement would have returned from the same
results. The other measurements SHALL run as before.

#### Scenario: Second start of the same build (AC-1)
- **GIVEN** the file of the first scenario and the same version and host
- **WHEN** `measureHost` runs again with measurements that fail the test if
  `benchmarkDecodeCost` or `calibrateEncoder` is called
- **THEN** neither is called; `benchmarkContention`, `benchmarkCopySpeed`,
  `benchmarkAudio`, `measureStartAndStop`, `detectTonemapSupport`,
  `detectVideoEncoder` and `readHostFingerprint` are called; the returned
  `decodeCostModel` and `calibration` (`kinds()`, `modesFor`, `fingerprint`)
  deep-equal the first run's

#### Scenario: A device host keeps both calibrations (AC-1)
- **GIVEN** a detected `vaapi` encoder, complete fake calibrations for `vaapi`
  and `software`
- **WHEN** `measureHost` runs twice
- **THEN** the file has `calibration:vaapi` and `calibration:software`, and the
  second run calls no calibration

### Requirement: A different build measures again

A start whose proxy version differs from the version of every record of a
section, whatever the parts, SHALL run that section's measurement and append a
record. The records of other builds SHALL stay in the list until
`RECORDS_KEPT` drops them. No stored difference is kept: a person reads the
difference between builds from the records.

#### Scenario: The proxy was updated (AC-2)
- **GIVEN** records written by `2.108.16`, same host
- **WHEN** a start of `2.108.17` runs
- **THEN** `benchmarkDecodeCost` and `calibrateEncoder` each run once, each
  section has a second record with `proxyVersion` `2.108.17`, and the first
  record is unchanged

#### Scenario: Back to the earlier build (AC-2)
- **GIVEN** the list of the scenario above
- **WHEN** a start of `2.108.16` runs
- **THEN** no measurement of a kept section runs, and the first record is used

### Requirement: What the fingerprint covers, and when a record is invalid

A record SHALL apply only while every part of its section equals the host's now
(`design.md` section 4): for `decodeCost` `ffmpeg`, `cpu`, `machine`,
`platform`, `threads` and `bound`; for `calibration:software` `ffmpeg`,
`encoder`, `x264`, `cpu`, `machine`, `platform`, `threads` and `bound`; for a
device `ffmpeg`, `encoder`, `device` and `driver`. A part that cannot be read
is `unknown`, and `unknown` equals only `unknown`. A part that is absent from a
record is a difference. `configurationKeyOf` SHALL return, for every
fingerprint and encoder it accepts, exactly what it returned before this
change.

#### Scenario: One part differs, one section is measured (AC-3)
- **GIVEN** records of every section of a vaapi host
- **WHEN** one part alone changes, once for each row below, and `measureHost`
  runs
- **THEN** exactly the sections of the row are measured again and the others
  are reused

| part that changes | measured again |
|---|---|
| `ffmpeg` | `decodeCost`, `calibration:software`, `calibration:vaapi` |
| `x264` | `calibration:software` |
| `cpu` | `decodeCost`, `calibration:software` |
| `machine` | `decodeCost`, `calibration:software` |
| `platform` | `decodeCost`, `calibration:software` |
| `threads` | `decodeCost`, `calibration:software` |
| `bound` (from none to 1.5, and 1.5 to 2) | `decodeCost`, `calibration:software` |
| `device` | `calibration:vaapi` |
| `driver` | `calibration:vaapi` |

#### Scenario: The detected encoder changes (AC-3)
- **GIVEN** records of every section of a vaapi host, and a start whose
  detection returns `libx264`
- **WHEN** `measureHost` runs
- **THEN** nothing is measured: `decodeCost` and `calibration:software` are
  reused and no `calibration:vaapi` is asked for, and the `calibration:vaapi`
  records stay in the file

#### Scenario: Unknown equals unknown (AC-3)
- **GIVEN** a record whose `cpu` is `unknown` and a host that reads `unknown`
- **WHEN** a start of the same build runs
- **THEN** the record is reused

#### Scenario: The key of local observations is unchanged (AC-3)
- **WHEN** `configurationKeyOf` is called with the fingerprints and encoders of
  `test/no-torrent/local-encoding-data.test.js` and
  `test/no-torrent/processor-bound-shares.test.js`
- **THEN** it returns the strings those tests assert today

### Requirement: A file that cannot be trusted is never used

A start SHALL treat the file as absent, measure, log the reason at warn level
and replace the file on the next save when it cannot be read for a reason other
than that it does not exist (a directory at the path, no permission), does not
parse, is not an object, has `sections` that is not an object, or has a list that
is not an array. A record that fails its checks (`design.md` section 11) SHALL
be skipped at lookup and the other records of the list SHALL still be used. The
start SHALL NOT fail because of the file, and SHALL NOT fail because the store
throws an error it did not expect: when `restore` or `save` throws,
`measureHost` SHALL log one warn line for each failed call, starting `host
calibration: ` and holding the error's message (`String(error)` for a thrown
value that is not an `Error`), and SHALL go on as it would without a store: the
section whose `restore` failed is measured, and a result whose `save` failed is
used.

#### Scenario: Corrupt and cut files (AC-4)
- **GIVEN** each of: an empty file, `{`, the valid file cut at half its
  length, `[]`, `{"sections":[]}`, `{"sections":{"decodeCost":{}}}`
- **WHEN** `measureHost` runs with a recording logger
- **THEN** both kept sections are measured, the logger got a warn line starting
  `host calibration: decode cost will be measured because the file is invalid:`,
  the file now parses and has one record per section, and nothing threw

#### Scenario: One bad record among good ones (AC-4)
- **GIVEN** a list whose newest record has `pixelsPerSec` `-1` and whose older
  record is valid for this build and host
- **WHEN** a start runs
- **THEN** the older record is used and the calibration is not run

#### Scenario: Records that fail their checks (AC-4)
- **GIVEN** a record for each of: no `results`; `proxyVersion` a number;
  `measuredAt` `0`, `NaN`, a string, `1e300` or 8 640 000 000 000 001; a decode
  model without `h264`; a decode model missing a family of `CALIBRATION_SETS`; a
  mode with `bySize` `[]`; a `pixelsPerSec` of `Infinity` serialised as `null`
- **WHEN** a start runs
- **THEN** none is used

#### Scenario: A time beyond the range of a Date (AC-4)
- **GIVEN** a record, valid for this build and host, whose `measuredAt` is
  `1e300`, and another whose `measuredAt` is 8 640 000 000 000 001 (one
  millisecond past 8 640 000 000 000 000, the last millisecond a `Date` holds,
  ECMA-262 "Time Values and Time Range"); and, as the boundary, a record whose
  `measuredAt` is 8 640 000 000 000 000 itself
- **WHEN** a start runs, and `restore` and `save` are called on the file directly
- **THEN** the first two are invalid like any other record: never used, no call
  throws, the section is measured, the warn line names the record's time as what
  is invalid, and the file after the next save holds no record beyond the range;
  the boundary record is valid and is used

#### Scenario: The path of the file is a directory (AC-4)
- **GIVEN** a directory at the path of `host-calibration.json`
- **WHEN** `measureHost` runs
- **THEN** both kept sections are measured, the logger got a warn line starting
  `host calibration: decode cost will be measured because the file is invalid:`,
  the save logs at warn level `not kept because the file could not be written`,
  the directory is untouched, no temporary file is left, and nothing threw

#### Scenario: The store throws (AC-4)
- **GIVEN** a store double whose `restore` throws an `Error`; one whose `save`
  throws; one whose `restore` and `save` both throw; one whose `restore` throws
  a string
- **WHEN** `measureHost` runs with a recording logger
- **THEN** the logger has one warn line starting `host calibration: ` and holding
  the message for each failed call, the measures are called in the order of a
  start without a store, and the returned keys and values equal those of a start
  without a store

### Requirement: A failed or incomplete result is never kept

The proxy SHALL NOT append a record when the decode cost model is null or lacks
a family of `CALIBRATION_SETS`, when a calibration has `assessmentComplete`
false, a refused mode or no mode, or when the measurement threw or was aborted
(`startupProcesses.signal`). Such a result SHALL still be used by the running
process exactly as today. A write that fails SHALL leave the previous file
byte for byte, log at warn level and not stop the start.

#### Scenario: Incomplete results (AC-5)
- **GIVEN** for each case: decode model `null`; a model without `hevc`;
  calibration `{ assessmentComplete: false, modes: [] }`; calibration with one
  `refused` entry; calibration with `modes: []`
- **WHEN** `measureHost` runs
- **THEN** the returned values are those of today, no record of that section is
  in the file, and the logger has `host calibration: <label> not kept because
  the result is incomplete: <what>`

#### Scenario: Device with no passing mode (AC-5)
- **GIVEN** a detected `vaapi` encoder whose calibration has no mode, and a
  complete software calibration
- **WHEN** `measureHost` runs
- **THEN** it returns the software encoder as today, keeps
  `calibration:software` and keeps nothing for `vaapi`

#### Scenario: Aborted run (AC-5)
- **GIVEN** an aborted `startupProcesses.signal` during the calibration
- **WHEN** `measureHost` rejects
- **THEN** the file is as it was before the run

#### Scenario: The write fails between the two steps (AC-5)
- **GIVEN** a `writeJson` that throws, and a real write whose rename is made to
  fail through the `fs` override of `writeJsonAtomic`
  (`test/no-torrent/atomic-json.test.js`)
- **WHEN** a save runs
- **THEN** the previous file is intact, no `.tmp` file is left, the logger got
  `not kept because the file could not be written` at warn level, and
  `measureHost` returned its results

### Requirement: Concurrent starts never corrupt the file or use a wrong record

A save SHALL write through `writeJsonAtomic` and SHALL read the file again
immediately before it appends, keeping the records of other sections that were
written since the start. The proxy SHALL NOT use a lock or wait on another
process.

#### Scenario: Two stores, one directory (AC-7)
- **GIVEN** two stores on one directory, both started on an empty directory;
  store A saves `decodeCost`, then store B saves `calibration:software`
- **WHEN** the file is read
- **THEN** it parses and has both records

#### Scenario: Interleaved saves of one section (AC-7)
- **GIVEN** two stores that both read the same file and then both save a
  record for `decodeCost`
- **WHEN** the file is read
- **THEN** it parses and holds at least one of the two records, and every
  record in it passes its checks

### Requirement: The records are bounded

A section's list SHALL hold at most `RECORDS_KEPT` records, the oldest dropped
first. `RECORDS_KEPT` SHALL be one named constant of the store, marked in its
comment as chosen, with 20 as its value, the window of `READINGS_KEPT`
(`design.md` section 13).

#### Scenario: The oldest is dropped (AC-6)
- **GIVEN** a section with `RECORDS_KEPT` records of versions `v1` to `vN`
- **WHEN** a record of a new version is saved
- **THEN** the list has `RECORDS_KEPT` records, `v1` is gone and the new record
  is last

### Requirement: The log says reused or measured, and why

Each kept section SHALL log, before its measurement or its reuse, one line
that starts `host calibration: <label>`, where the label is `decode cost` or
`<encoder name> calibration`, and says either `restored from <path>: measured
<ISO time> by proxy v<version>, <age> ago, took <s>s then and is not run now`
with the parts, or `will be measured because <reasons>` with every reason that
applies from: `there is no file <path>`, `the file has no record for it`, `the
file is invalid: <what>`, `no state directory is set, so nothing is kept`,
`the proxy version changed from <old> to <new>`, `the host changed: <part>
(was <old>, now <new>)`. After a save it SHALL log `kept in <path> as record <n>
of <m> (proxy v<version>, <ISO time>)` or `not kept because <reason>`, and, when
an earlier record with the same parts exists, one line `compared with proxy
<version> of <ISO time>:` with the earlier and the new value of every figure
the existing measurement lines print. Text that comes from the file is written
in these lines as the requirement "A log line never carries file text raw" says:
`<old>` of the version, `<part>` and `<old>` of a part, `<version>` of the
compared record and the family or preset names of its figures are logged forms,
and `<new>` and `now <new>` are the host's own and are written as they are.

#### Scenario: Restored (AC-L)
- **GIVEN** the file of the first scenario and a recording logger
- **WHEN** a start of the same build runs
- **THEN** the log has, for each of the two kept sections, one line matching
  `host calibration: (decode cost|libx264 calibration) restored from .+host-calibration.json: measured 20\d\d-\d\d-\d\dT.+Z by proxy v2.108.16, .+ ago, took \d+(\.\d+)?s then and is not run now; ` and none of the lines
  `hwaccel: decode cost measured for` and `calibration: libx264 "`

#### Scenario: Measured, with each reason (AC-L)
- **GIVEN** a recording logger and, in turn: no file; a file with no record for
  the section; a corrupt file; an empty state directory value; a record of
  another version; a record whose `cpu` differs; a record of another version and
  another `cpu`
- **WHEN** `measureHost` runs
- **THEN** the line before the measurement is, respectively, `... will be
  measured because there is no file <path>`; `... the file has no record for
  it`; `... the file is invalid: <what>`; `... no state directory is set, so
  nothing is kept`; `... the proxy version changed from "2.108.16" to 2.108.17`;
  `... the host changed: "cpu" (was "A", now B)`; `... the proxy version changed
  from "2.108.16" to 2.108.17; the host changed: "cpu" (was "A", now B)`

#### Scenario: Comparison with the earlier record (AC-L)
- **GIVEN** a record of `2.108.16` whose `libx264 "fast"` reads 8.0 Mpx/s at
  640x360 and a new measurement that reads 10.1
- **WHEN** the new record is saved
- **THEN** the log has `host calibration: libx264 calibration compared with
  proxy "2.108.16" of <ISO time>:` and, in it, `"fast" 640x360=8.0->10.1Mpx/s`

#### Scenario: Nothing to compare with (AC-L)
- **GIVEN** a first record, or an earlier record whose parts differ
- **WHEN** the new record is saved
- **THEN** the log has `host calibration: <label> has no earlier record on this
  host to compare with`

### Requirement: A log line never carries file text raw

A value that comes from `host-calibration.json` SHALL appear in a log line only
as its logged form, so that a line break or an over-long text in the file can
neither forge nor flood a log line. The values are: a record's proxy version, the
name and the value of a part, the name of a section, a family or a preset name,
the message of the JSON parse error, and a figure that fails its check. The
logged form of a value is `JSON.stringify(value)` when that text has at most
`LOGGED_VALUE_MAX` characters; otherwise it is `JSON.stringify` of the longest
prefix of the text (the value itself when it is a string, else its
`JSON.stringify` text) followed by `...` whose `JSON.stringify` has at most
`LOGGED_VALUE_MAX` characters. `LOGGED_VALUE_MAX` SHALL be one named constant
exported by the store, marked in its comment as chosen, at least as large as the
logged form of every value the tests' fixture host reads; the tests use the
constant and name no number. A value the host reads itself (the running proxy
version, the `now` value of a part) is not file text and is written as before. A
part name or section name is file text even when the host has the same name.

#### Scenario: A line break or a control character in the file forges nothing (AC-L)
- **GIVEN** a file in which, in turn, a record's proxy version, a part value, a
  part name, a section name, a preset, a family, and a figure that fails its
  check hold `9\nforged`, or `9` and the escape character (U+001B); and a file
  that does not parse whose text holds a line break within the parse error's
  context
- **WHEN** a start runs with a recording logger
- **THEN** no recorded line holds a line feed, a carriage return or a C0
  control character (U+0000 to U+001F), the characters `JSON.stringify`
  escapes, and the
  line that shows the value holds its `JSON.stringify` text, for example
  `the proxy version changed from "9\nforged" to 2.108.17`

#### Scenario: An over-long value in the file floods nothing (AC-L)
- **GIVEN** the same places as the scenario above, each holding `4 * LOGGED_VALUE_MAX`
  copies of `9`
- **WHEN** a start runs with a recording logger
- **THEN** the line that shows the value holds `"` followed by `LOGGED_VALUE_MAX - 5`
  nines, `...` and `"` (`LOGGED_VALUE_MAX` characters), and no line holds a run of
  more than `LOGGED_VALUE_MAX - 5` nines

#### Scenario: The limit itself (AC-L)
- **GIVEN** a part value of `LOGGED_VALUE_MAX - 2` nines (its `JSON.stringify` has
  `LOGGED_VALUE_MAX` characters) and, in another run, `LOGGED_VALUE_MAX - 1` nines
- **WHEN** a start runs
- **THEN** the first is logged whole and the second is cut to `LOGGED_VALUE_MAX - 5`
  nines and `...`

### Requirement: No state directory, nothing kept

When the state directory is "" (`bin/cli.js:150`) the store SHALL read and write
nothing, the proxy SHALL measure as it does today, and the log SHALL give
reason `no state directory is set, so nothing is kept`.

#### Scenario: Nothing is written anywhere (AC-8)
- **GIVEN** a store handed an empty path and a `writeJson` that fails the test
  if called
- **WHEN** `measureHost` runs
- **THEN** both kept sections are measured, the results are as today and
  `writeJson` was not called

### Requirement: The rest of the startup is unchanged

`measureHost` SHALL return the same keys, with values of the same shape, as
before, SHALL run the measurements that are not kept with the same arguments in
the same relative order, and SHALL leave `bin/cli.js` and the tunnel connection
untouched.

#### Scenario: Order and keys (AC-9)
- **WHEN** `measureHost` runs without a store, as `test/no-torrent/measure-host.test.js`
  does today
- **THEN** the calls are `detectVideoEncoder`, `readHostFingerprint`,
  `benchmarkDecodeCost`, `benchmarkContention`, `calibrateEncoder`,
  `benchmarkCopySpeed`, `benchmarkAudio`, `measureStartAndStop`,
  `detectTonemapSupport`, and the returned keys are those of today
