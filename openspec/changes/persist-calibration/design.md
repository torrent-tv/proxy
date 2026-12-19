# Design: Keep the proxy's calibration results between starts

Written to be executed as specified. Facts carry their anchor; a statement
without one is marked as an assumption (section 12). Paths are in the proxy
repository at `origin/main` fcac96b1 unless another repository is named.

## 1. Facts read

1. `measureHost` runs, in this order (`services/encode/measure-host.js`):
   `detectVideoEncoder` (:56), `benchmarkDecodeCost` (:71), `benchmarkContention`
   (:78), `readHostFingerprint` (:94), `calibrateEncoder` for the detected
   encoder (:100) and for software when the detected one is not software (:106),
   `benchmarkCopySpeed` (:134), `benchmarkAudio` (:138), `measureStartAndStop`
   (:148), `detectTonemapSupport` (:155). It returns the results that
   `wireOutputs` takes as constructor arguments (`server.js:413-420`).
2. A calibration is `{ modes, refused, assessmentComplete }`
   (`services/encode/calibration.js:196`, :349). `assessmentComplete` is true
   when every mode failed the correctness check, or when at least one reading
   was taken (:241, :282). Only a complete one enters `calibratedModes`
   (`measure-host.js:101-103`). When the detected device ends with no mode,
   `measureHost` falls back to software (`measure-host.js:114-121`).
3. The decode cost model is `{ families, ...families.h264 }`
   (`services/encode/hwaccel.js:719-744`), null when the H.264 family did not
   fit (:719-734).
4. `services/encode/fingerprint.js` reads the ffmpeg version token (`parseFfmpegVersion`, :53-56),
   the libx264 build from one encoded frame (`parseX264Version`, :63-72),
   `os.cpus()[0].model` (:329), `CPU_THREADS` (:330), the cores this process may
   use when fewer than the host's (:331), and for a device encoder the device
   model and driver (:316-325). A part that cannot be read is `unknown` (:45).
   Its header says "the key is per ENCODER, not per host": a changed graphics
   driver keeps what is known about the software encoder (:15-17).
   `configurationKeyOf` (:115-137) builds that key: for software ffmpeg,
   encoder, x264, cpu, threads and `bound` (only where it binds); for a device
   ffmpeg, encoder, device model, driver.
5. The fingerprint has two users today: `LocalObservations`
   (`services/encode/LocalObservations.js:146`, keys of kept readings) and
   `wire-outputs.js:821` (which keys `load` receives). Nobody uses it to keep a
   startup measurement. `LocalObservations` drops figures whose key no longer
   matches (:189-211) and keeps at most `READINGS_KEPT` readings per key
   (:77, :207).
6. The decode readings and the software encode readings are divided by the
   share of the machine other work left, so they are "for a machine with
   nothing else running": decode in `hwaccel.js:786-791` (`quietSpeed`), encode
   in `measureEncodeSlope` (`hwaccel.js:1466`, :1515-1516; hardware encoders are
   kept as read, :1456-1457). The copy speed (`hwaccel.js:1841`), audio
   (`audio-calibration.js:19-42`, `-benchmark rtime`), start and stop
   (`start-stop-cost.js:111-165`, wall time) and contention (`hwaccel.js:622-702`,
   `contention.js:112-126`: ratio of two raw decode speeds; `decodePipedStream`
   is called with no processor cores and its `freeShare` is not used) carry no
   such division.
7. Same host, two starts, the add-on aarch64 host (proxy log 2026-12-16 with
   proxy 2.108.0, and 2026-12-19 with 2.108.16; other work took 47-64 % of the
   machine during the first calibration and 0-46 % during the second):

   | value | 2026-12-16 | 2026-12-19 | change |
   |---|---|---|---|
   | contention beside 2 jobs | 2.78x | 4.69x | +69 % |
   | copy speed | 54x | 166x | +207 % |
   | audio, 24 readings, total | 17.81 s | 10.12 s | -43 % |
   | first piece of a start | 2.23 s | 0.95 s | -57 % |
   | libx264 `fast` at 640x360 | 8.0 Mpx/s | 10.1 Mpx/s | +26 % |
   | libx264 `superfast` at 640x360 | 28.9 Mpx/s | 35.8 Mpx/s | +24 % |
   | h264 pixel term of the decode model | 0.003536 | 0.004117 | +16 % |

   The two starts differ in proxy version as well as in load, so the table
   does not attribute a change to load alone.
8. Where state lives. `bin/cli.js:150` resolves `--state-dir` once: the value
   named, the installed proxy's own directory when none is named
   (`PROXY_ROOT`, `LocalObservations.js:70`), or "" for nothing kept.
   Docker: `--state-dir /data` with a volume (`Dockerfile:7`, :69).
   Home Assistant add-on: `--state-dir /data` (`ha-addon/torrent_tv_proxy/run.sh:26`),
   "the only directory the Supervisor keeps" across restarts and updates
   (`run.sh:23-26`). Measured: the Supervisor log of 2026-12-19 shows the
   container stopped, cleaned and a new one started for the update
   (`ha-supervisor-1250-1300.log`, 13:55:04 to 13:55:08 Amsterdam), and the
   proxy log after it says `local observations: 8 key(s) kept from
   /data/local-observations.json`: a file in `/data` survived a recreation.
   npm CLI: the default is inside the installed package, so an upgrade that
   replaces the package directory takes the file with it (assumption 4).
9. A file is written with `writeJsonAtomic` (`utils/atomic-json.js:20-44`):
   temporary file named with the process id and a counter beside the target,
   then rename; the temporary file is removed on failure. `LocalObservations`
   is handed it by `wire-outputs.js:814-818`.
10. What identifies a build. The running proxy knows its package version only:
    `bin/cli.js:48`, `server.js:90-91`, `/healthz` (`routes/healthz/get.js`).
    It embeds no commit: the published tarball's `package.json` of 2.108.16 has
    no `gitHead` (read from the tarball). The registry's `gitHead` for 2.108.16
    is `a4ff1e28`, and `git show a4ff1e28:package.json` has version 2.108.16.
    The release workflow tags `v<version>` on the commit that versioned it and
    fails when the tag points elsewhere, and publishes only from that commit
    (`.github/workflows/main.yml:493-513`); the add-on installs exactly
    `@torrent-tv/proxy@${PROXY_VERSION}` (`ha-addon/torrent_tv_proxy/Dockerfile:24-37`).
    So for every published build the package version names exactly one commit
    and one tarball.
11. Persisted-state practice. One JSON file per concern in the state
    directory, written atomically, read by a component that owns it
    (`LocalObservations.js`); a history is bounded by a named constant with a
    stated role (`READINGS_KEPT = 20`, "a history window, not a figure about
    the machine", :72-77); no route exposes `local-observations.json`
    (`routes/` has none; only `docs/encode-architecture.md:951` names it), so a
    person reads it as a file and through the log; the log is a file in the
    same directory, rotated at `MAX_FILE_BYTES` with one previous turn kept
    (`utils/logger.js:41`, :135-138).

## 2. The owner's rule for reuse

A stored result is reused on a start of the same exact proxy build; a different
build measures again, whatever the fingerprint says. "Same exact build" is the
package version string, equal byte for byte (fact 10: one version, one commit,
one tarball; nothing finer is exposed, and adding a commit identifier would
change the release workflow, which this task does not). The add-on may be
rebuilt or updated with the same `PROXY_VERSION`; that is the same proxy build
and reuses its records (fact 10, the add-on installs the pinned version).
A working tree with unreleased edits reports the version of the last release,
so a developer's edit between two releases does not remeasure (assumption 1).

## 3. What is kept, per measurement

A measurement is kept when its value belongs to the host and the installed
ffmpeg and does not depend on what else the machine did while it was taken.

| measurement | depends on | decision |
|---|---|---|
| encoder detection (`detectVideoEncoder`) | devices present and working now | runs every start: it chooses the encoder the fingerprint and the kept records are looked up for, and tests that a device still works |
| fingerprint | the installed ffmpeg, host, devices | runs every start: it is the key |
| decode cost model | ffmpeg's decoders, CPU, cores this process may use; divided by the free share (fact 6) | **kept** |
| encoder calibration, one per kind (the detected encoder, and software when that is not software) | ffmpeg, x264, CPU, cores; for a device the device and driver; software readings divided by the free share, device readings as read because the device limits them (fact 6) | **kept** |
| contention | CPU and memory path, but a ratio of two raw readings taken under whatever load there was (fact 6) | runs every start |
| copy speed | host, raw reading | runs every start |
| audio | CPU, raw reading | runs every start |
| start and stop cost | host and encoder, raw wall time | runs every start |
| tone-mapping support | the filters the ffmpeg build lists; no waiting | runs every start |

Reason for the split: a figure that carries the load of the moment it was read
would be frozen by keeping it. Fact 7 shows the raw figures moving by 43 % to
207 % between two starts of one host, while the divided figures moved by 16 % to
26 %. Keeping a divided figure is as exact as measuring it again; keeping a raw
one makes one reading the figure for every later start of the build. A raw
figure that the product later wants kept needs a division by the free share
first, which is a change to the measurement and out of scope.

Hardware fallback: a device that passed detection and none of whose modes passed
the product's check has no complete result (section 11, row "failed value"), so
nothing is kept for it; its software calibration is kept. The fallback to
software in `measure-host.js:114-121` is unchanged.

## 4. What the fingerprint covers, per kept measurement

The existing fingerprint parts, plus two the facts above leave out.

| part | read from | in decode cost | in software calibration | in device calibration |
|---|---|---|---|---|
| `ffmpeg` | first line of `ffmpeg -version` | yes | yes | yes |
| `encoder` | detected encoder's name | no | yes | yes |
| `x264` | version text in one encoded frame | no | yes | no |
| `cpu` | `os.cpus()[0].model` | yes | yes | no |
| `machine` (new) | `/proc/device-tree/model`, else `unknown` | yes | yes | no |
| `platform` (new) | `os.platform()` and `os.arch()` | yes | yes | no |
| `threads` | `CPU_THREADS` | yes | yes | no |
| `bound` | cores this process may use, only where fewer than the host's | yes | yes | no |
| `device` | device model | no | no | yes |
| `driver` | driver and its version | no | no | yes |

Why each is in: decode and software encoding run on the CPU through the
installed ffmpeg and libx264; a device figure is limited by the device and
driver and not the cores (`hwaccel.js:1456-1457`, and `configurationKeyOf`
leaves cpu out for devices, `fingerprint.js:127-136`); cores matter because the
readings are a share of them (`fingerprint.js:23-28`). `machine` and `platform`
are new because `cpu` alone may not tell two boards apart (assumption 2): both
are read, not chosen, the way the other parts are.

Each kept measurement is a section (name in brackets): decode cost
(`decodeCost`) and one calibration per encoder kind (`calibration:<kind>`). A
section is looked up with its own parts, so a graphics driver update keeps the
decode cost and the software calibration, as the header of `fingerprint.js` says
(:15-17); a CPU model or `bound` change invalidates both and leaves a device
calibration.

Not covered, said as unknown: the kernel release outside a built-in driver's
version, the clock governor and temperature (`host-load` logs `cpu=1500MHz
temp=56C` but they are not read for the key), and ffmpeg's shared libraries
below its own version token (a decoder library replaced under an unchanged
ffmpeg version, assumption 3).

`configurationKeyOf` keeps its output for every input it has today (a test pins
it, AC-3), so `local-observations.json` keys stay valid. The parts of one
fingerprint are exposed by a new function that returns the named parts of a
section's key, from which `configurationKeyOf` is built, so a part has one
reader.

## 5. The record and the file

File: `host-calibration.json` in the state directory, one JSON text written by
`writeJsonAtomic`.

```
{ "sections": {
    "decodeCost":           [ Record, ... ],
    "calibration:software": [ Record, ... ],
    "calibration:vaapi":    [ Record, ... ] } }
```

A list holds records oldest first. A record:

```
{ "proxyVersion": "2.108.16",            // the build, section 2
  "measuredAt": 1766148000000,            // ms since the epoch, the clock of `now()`
  "measuredSeconds": 122.0,               // how long the measurement ran
  "parts": { "ffmpeg": "8.1.3", ... },    // the parts of section 4 that apply
  "results": ... }                         // the measurement's own result
```

`results` of `decodeCost` is `families` (the model is rebuilt as
`{ families, ...families.h264 }` by one function shared with
`benchmarkDecodeCost`, fact 3). `results` of a calibration is `modes` as
`calibrateEncoder` returns them (`CalibratedMode[]`, `calibration.js:81-97`:
preset, `pixelsPerSec`, `bySize`, `interpolationError`, `segmentKbps`), plain
JSON. The file carries no schema number: a record written by another proxy
version is not reused by rule (section 2), and the version is on every record.
A record a newer version cannot read is "invalid" (section 11) and is treated
as absent.

## 6. Lookup and flow

`HostCalibrationStore` (`services/encode/HostCalibrationStore.js`) owns the
file and every fact in it. It is handed the file path ("" for none), the
package version, `writeJson`, `now` and the logger (as `LocalObservations` is,
`LocalObservations.js:122`); `server.js` builds it from the resolved
`stateDir` and `version` (`server.js:91`) and passes it to `measureHost`.
`measureHost` does not read or write the file.

Interface:

1. `restore(section, parts)` returns `{ results, record }` for the newest record
   of the section whose `proxyVersion` equals the store's and whose `parts`
   equal `parts`, or `{ reason }` (section 10), and logs the restore or measure
   line.
2. `save(section, { parts, results, measuredSeconds })` appends a record,
   drops the oldest beyond the bound (section 8), reads the file again first so
   other sections written since the start are kept, and writes atomically. It
   logs the line that says the record is kept or not and the comparison line.
   It refuses a result that does not pass the checks of section 11.

`measureHost` new order (the measurements themselves and their arguments are
unchanged):

1. `detectVideoEncoder`.
2. `readHostFingerprint` (moved up from between contention and calibration; it
   needs only the detected encoder).
3. `restore("decodeCost", ...)`; when there is no record, `benchmarkDecodeCost`
   then `save`.
4. `benchmarkContention`.
5. For the detected encoder, and for software when that is not the detected
   one: `restore("calibration:<kind>", ...)`; when there is no record,
   `calibrateEncoder` then `save` of a complete result.
6. Copy speed, audio, start and stop, tonemap, as today.

`HostCalibration` and the other results are built from restored or measured
values by the same code, so a restored run returns values deep-equal to the
ones the measured run returned (AC-1).

The store reports a file it cannot use and does not throw for it, but "the start
never fails because of the file" does not rest on that: `measureHost` calls
`restore` and `save` each inside its own `try`. A call that throws is logged at
warn level as `host calibration: <what failed>: <message>` (`String(error)` for a
thrown value that is not an `Error`), the section whose `restore` failed is
measured, and the result of a measurement whose `save` failed is used. The `try`
holds the store call only: a measurement that throws, and an abort, are not
caught (section 11, AC-4).

### Interface details the tests fix

The text above leaves these open. The tests (`tasks.md`, "Test plan") fix them as
below, and only these; nothing else of the store's shape is tested.

1. `new HostCalibrationStore({ filePath, version, writeJson, now, logger })`.
   `filePath` is the path of `host-calibration.json` itself ("" for none),
   `version` the package version string, `writeJson(filePath, value)` is
   synchronous and throws on failure (`writeJsonAtomic`, as `LocalObservations`
   is handed it), `now()` returns milliseconds, `logger` has `info` and `warn`.
   The module `services/encode/HostCalibrationStore.js` exports
   `HostCalibrationStore`, `RECORDS_KEPT` and `LOGGED_VALUE_MAX` (section 10).
2. `restore` and `save` are synchronous. `restore(section, parts)` returns
   `{ results, record }` or `{ reason }`. It answers from the file as the store
   read it at its first `restore` (the start): a `save` of the same store does
   not change what a later `restore` of that store says, so a first start on an
   empty directory logs `there is no file` for both sections (AC-F step 1).
   `save` reads the file again (section 9).
3. `measureHost` takes the store as `hostCalibrationStore`. It is optional:
   without it `measureHost` measures as it does today.
4. The label of the log lines comes from the section and the parts: `decode
   cost` for `decodeCost`, `<parts.encoder> calibration` for a calibration.
5. `HostFingerprint` gains `machine` (a string, `unknown` where not readable) and
   `platform` (a string that names `os.platform()` and `os.arch()`). The parts
   of section 4 take their values from the fingerprint: `ffmpeg`, `x264`, `cpu`,
   `machine`, `platform` and `threads` as the fingerprint has them; `encoder`
   is the encoder's name; `device` and `driver` are `devices[kind].model` and
   `.driver`, `unknown` when absent; `bound` is `boundCores`, a key that is
   present only where `boundCores` is a finite number.
6. `save(section, { parts, results, measuredSeconds })` is given `measuredSeconds`
   as a finite number of at least 0. How `measureHost` tells the store that a
   result is incomplete, so that the line `not kept because the result is
   incomplete: <what>` is logged, is left to the implementation: the tests look
   at the log line and the file only.

## 7. Where a person reads the records

1. The file `host-calibration.json` in the state directory (`/data` on the
   add-on and in Docker). Precedent: `local-observations.json`, read as a file;
   no route exposes it (fact 11).
2. The log, one line per measurement at the start and one when it is kept
   (section 10). The comparison line prints the earlier record's values beside
   the new ones. Precedent: every existing measurement already prints its
   figures in the log (`calibration.js:329-346`, `hwaccel.js:795-805`), and the
   log is kept in the same directory (fact 11).

No route, no CLI command and no stored difference. The difference between two
builds is read from two records.

## 8. How many records are kept

Unbounded growth is not acceptable: a record is about 0.8 KB (decode cost) and
2.2 KB (software calibration of five presets) in the JSON of section 5, measured
on a built object with the figures of the 2026-12-19 log (assumption 5, number
formats are estimated), so about 3 KB per proxy release and a device adds about
as much; at the 4 starts-with-an-update of 2026-12-19 that is about 12 KB a day,
about 4 MB a year, and the add-on's `/data` also holds the log up to
`MAX_FILE_BYTES` (fact 11). "Nothing stale stays on disk" (meta `AGENTS.md`
Process rule 4).

The count is one named constant of the store, `RECORDS_KEPT`, per section,
"marked as chosen" in its comment. Nothing in the code or rules derives its
value: the precedents are `READINGS_KEPT = 20` (a history window, chosen) and
`MAX_FILE_BYTES` with one previous turn (chosen), and two records is the least
that serves the two stated uses (reuse and one comparison). The value is 20, the
window of `READINGS_KEPT`, chosen by the coordinator because the owner set no
count (section 13); tests use the exported constant and name no number (AC-6).

The oldest record of a list is dropped first, whatever its build or host: a
list shared by two hosts' worth of parts (a disk moved between boards) keeps
the newest.

## 9. Concurrent starts

1. Two writers never produce a half file: each writes its own temporary file
   (`pid` and counter in the name) and renames over the target (fact 9).
2. A writer reads the file again just before it appends, so a record another
   process wrote since the start stays. Two writers that read at the same
   moment lose one append: the loser is measured again on its next start. The
   cost is one measurement, never a wrong figure, because every record is
   checked against its own build and parts on every lookup.
3. No lock, no lock file, no wait on another process (meta `AGENTS.md`, user
   rule on locks).

## 10. Log lines

Each line starts `host calibration: <label>`, where `<label>` is `decode cost`
or `<encoder name> calibration` (`libx264 calibration`, `h264_vaapi
calibration`). Time stamps are ISO 8601 UTC; an age is the clock `now()` minus
`measuredAt`, in the largest whole unit among days, hours, minutes, seconds.

1. Reused, before the measurement it replaces:
   `host calibration: <label> restored from <path>: measured <ISO> by proxy v<version>, <age> ago, took <s>s then and is not run now; <part>=<value> ...`
2. Measured, before the measurement runs (this is the wait the line names):
   `host calibration: <label> will be measured because <reasons>`.
   `<reasons>`, in this order, those that apply:
   1. `there is no file <path>`
   2. `the file has no record for it`
   3. `the file is invalid: <what>` (also logged at warn level)
   4. `no state directory is set, so nothing is kept`
   5. `the proxy version changed from <old> to <new>` where `<old>` is the
      version of the section's newest record and differs from the running one
      (a logged form, item 5 below; `<new>` is the running version as it is)
   6. `the host changed: <part> (was <old>, now <new>), ...` against the same
      newest record (`<part>` and `<old>` are logged forms; a part the record
      lacks is `was absent`, one the host lacks `now absent`; `<new>` as it is)
   When the newest record equals the running version and the parts, there is
   no measurement, only line 1. When the newest record differs in both, both
   5 and 6 are given.
3. After a measurement:
   `host calibration: <label> kept in <path> as record <n> of <m> (proxy v<version>, <ISO>)`
   or `host calibration: <label> not kept because <reason>` with reason one of
   `the result is incomplete: <what>`, `the file could not be written: <error>`
   (warn), `no state directory is set`.
4. After a record is kept, when an earlier record of the section has the same
   `parts` (any version):
   `host calibration: <label> compared with proxy <version> of <ISO>: <figures>`
   where `<version>` is a logged form (item 5) and `<figures>` are, for decode
   cost, per family `<family> pixel
   <before>-><after> bitrate <before>-><after> constant <before>-><after>`
   (the terms of the line `hwaccel: <family> decode cost = ...`), and for a
   calibration, per preset `<preset> <W>x<H>=<before>-><after>Mpx/s ...
   interpolation error <before>%-><after>%` (the figures of the line
   `calibration: <encoder> "<preset>" ...`); `<family>` and `<preset>` are
   logged forms. A value on one side only is
   written `none` on the other. Where no earlier record has the same parts:
   `host calibration: <label> has no earlier record on this host to compare with`.
5. Text from the file. The file is untrusted input (meta `AGENTS.md`, Security,
   rules 1 and 5: output is escaped for the context it is written into, here a
   log line): a person or a program can edit it, and a line break in a value
   would start a line that this proxy did not write, and an over-long value
   would make a line as long as that value (the log is bounded only by its own
   `MAX_FILE_BYTES`, `utils/logger.js:41`). So every value that comes from the file
   (a record's proxy version, the name and value of a part, the name of a
   section, a family or a preset name, the message of the JSON parse error, a
   figure that fails its check) is written in a line only as its logged form:
   `JSON.stringify(value)` when that has at most `LOGGED_VALUE_MAX` characters,
   else `JSON.stringify` of the longest prefix of the text (the value itself for
   a string, else its JSON text) followed by `...` that has at most
   `LOGGED_VALUE_MAX` characters. The result is always a JSON value of at most
   `LOGGED_VALUE_MAX` characters without a line feed, carriage return or C0
   control character, the characters `JSON.stringify` escapes. DEL, the C1
   range and U+2028/U+2029 are written as they are: the logger ends a line with
   `\n` only (`utils/logger.js:133`). The bound is per value: a line holds as
   many values as the file has parts, families or presets, and a file with
   thousands of them makes a long line; writing it takes write access to the
   state directory, which also holds the log, and `LocalObservations.js:185`
   puts no size limit on its file either.
   `LOGGED_VALUE_MAX` is one exported named constant of the store, marked in its
   comment as chosen (meta `AGENTS.md`, Engineering judgement); the owner set no
   limit. It is at least as large as the logged form of the longest value the
   test fixtures read, so a real host's values are written whole. The running
   version and the host's own part values are not file text and stay as they are.
   Precedent: `LocalObservations.js:177-189` logs only the path and counts of its
   file and none of its text.

## 11. Ways a record can be wrong

| way | handling | check |
|---|---|---|
| proxy version differs | not reused, measured, reason 5 | AC-2 |
| a part differs | not reused, measured, reason 6 names every part | AC-3 |
| no file, no record | measured, reasons 1, 2 | AC-4 |
| file does not parse, is cut short, is not an object, `sections` is not an object, a list is not an array | whole file treated as absent, measured, reason 3 with `what`; the next save replaces the file | AC-4 |
| one record fails its checks (missing field; `proxyVersion` not a string; `measuredAt` not a finite number from 1 to 8 640 000 000 000 000, the last millisecond a `Date` holds (ECMA-262), because `new Date(measuredAt).toISOString()` throws beyond it; a figure that is not a finite number where one is required; a `pixelsPerSec` or a term below zero; a mode with no sizes; a decode model with `families` that lacks `h264` or any family `benchmarkDecodeCost` lists) | that record is skipped at lookup, the others stay; the skip is logged as reason 3 only when no other record matches | AC-4 |
| the file cannot be read for a reason other than that it is absent (a directory at the path, no permission) | the file is invalid (read error), whole file treated as absent, reason 3 with `what`; the save fails too and is logged `not kept because the file could not be written` | AC-4 |
| `restore` or `save` throws an error the store did not expect | logged at warn level, the section is measured as without a store, the start continues (section 6) | AC-4 |
| failed value: decode model null or lacking a family of `CALIBRATION_SETS`; calibration with `assessmentComplete` false, any refused mode, or no mode; a measurement that threw or was aborted | never saved; the result is used for this process as today; line `not kept because the result is incomplete: ...` | AC-5 |
| write fails (disk full, read-only directory, killed between temporary file and rename) | the old file is intact; `not kept because the file could not be written`; the proxy starts | AC-5 |
| two starts at once | section 9 | AC-7 |
| directory is "" | nothing read or written; reason 4 | AC-8 |

A refused mode is not kept because a refusal cannot be told from a transient
failure (a device busy, a 60 s encode timeout under load,
`calibration.js:144`): keeping it would turn one bad start into a mode
never offered again. The cost is that a host with a refusal that always happens
measures that encoder every start, as it does today.

## 12. Assumptions (marked; each with the measurement that settles it)

1. A tree with unreleased edits has the version of the last release
   (`package.json` is changed by the release workflow, `main.yml:493-513`). It
   is why two builds of one version can exist; the owner's rule uses the
   version. Settled by: nothing in this task; recorded as the rule's limit.
2. `os.cpus()[0].model` may read `unknown` or the same text on two boards with
   the same core count on aarch64 Linux (libuv). Settled by: the new log line
   prints `cpu=` and `machine=` on the add-on host at the first start; if
   `cpu` prints a real model, `machine` is redundant there and harmless.
3. A decoder library replaced under an unchanged ffmpeg version token is not
   detected. Settled by: not measurable here; it is the limit of the version
   token (`fingerprint.js:53-56`).
4. `npm i -g` replaces the package directory, taking a file kept there with it.
   Settled by: running an upgrade on a scratch prefix; not done here, because
   the effect is only a measurement on the next start.
5. Record sizes in section 8 come from a built object with the log's figures,
   not from a written file. Settled by: the file on the add-on host after the
   first start (AC-9 prints its size).

## 13. Count of records

The owner set no count (decisions 1 to 3 of section 2). `RECORDS_KEPT` is 20,
the window of `READINGS_KEPT` in `LocalObservations`, the stored proxy state
nearest in kind. It is a named constant marked as chosen (meta `AGENTS.md`,
Engineering judgement, "A number that must be chosen for now is a named
constant marked as chosen"). The value changes only that constant; the spec
and the tests do not depend on it.

## 14. The five answers

1. Viewer: no change in what is offered; the proxy still measures before it
   connects, and measures less on a start of a build that has run on this host.
2. Cost to build: one store module, one fingerprint function, one reorder in
   `measureHost`, one wiring line, docs.
3. Cost to maintain: the store owns the file; a new kept measurement is a new
   section name and its parts, and a change to how a kept value is measured
   ships in a new proxy version, which measures again by rule.
4. Alternatives: (a) key by a digest of the measurement code, rejected by the
   owner's decision 2; (b) keep all nine measurements, rejected in section 3
   (raw readings move 43-207 % between starts); (c) one record for the whole
   host, rejected because a graphics driver update would measure the software
   encoder again against the header of `fingerprint.js`; (d) a stored
   difference, replaced by the owner's decision 3.
5. Undo: delete `host-calibration.json`; every record is a copy of a
   measurement the next start makes again.
