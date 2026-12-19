# Design: Measure a copy output's open from a speed reading that does not contain it

Issue: torrent-tv/meta#481. Code read at proxy `origin/main` 2c8ab9c8. The
"census log" is `logs/session-logs-2026-12-13-ttv477-census/proxy-census-3h.log`
on the owner's Mac (proxy 2.107.127 on the Home Assistant host, 125845 lines of
`encode input selection`). Line numbers below are of 2c8ab9c8; the issue's were
of 1fa0adf3 and are given where they differ.

## 1. Facts

### 1.1 The issue's facts, checked

1. Confirmed. Every `encode input selection` line of the census log carries
   `"targetBytes":0` (`grep -o '"targetBytes":[0-9]*' | sort | uniq -c` →
   `125845 "targetBytes":0`). The first such line (census log line 7) reads
   `"openSeconds":0,"openMeasured":true`, `"copyBytesPerMs":4344.67`, one probe
   `{"end":38,"limitBytes":0,"bytes":21902880,"result":"size","bound":"target"}`
   and `"minimumBytes":12989284` for the one piece #37.
2. Confirmed. `#sizingFor` returns `bytes: Math.floor(rate * open.seconds * 1000)`
   (`services/encode/EncodeInputs.js:410–414`; issue `:386–391`), with
   `open = this.#openOf(output)`, which is `RunCosts.openOf`: the median of this
   output's noted opens, else the host's startup `firstByteWaitSec` marked
   `measured: false` (`services/encode/run-costs.js:129–134`).
3. Confirmed and extended. The census log has 77 `opened in` lines, all
   `opened in 0.00s`, and 48 `open not measured (… at a measured <s>x the piece
   takes longer than that)` lines, i.e. a negative rest (`run-open.js:37–38`).
   77 + 48 = 125, and every one of the 125 runs is one piece (`#n..#n`): its
   `from` equals its `to` in every line. Run #38: `first piece named at 1432ms,
   8.842s of film at 6.17x`. Over the 125 runs the time to the first piece is
   476 ms minimum, 1840 ms median, 10371 ms maximum.
4. Confirmed. `#noteOpen` takes `speed = run.speedX > 0 ? run.speedX :
   this.#speedReadings.windowOf(session).at(-1)?.speed ?? 0`
   (`services/encode/EncodeRuns.js:1470`; issue `:1441`) and
   `openSeconds = (firstNamedMs - waitedMs) / 1000 - pieceSeconds / speed`
   (`services/encode/run-open.js:37`). `speedX` is the run's newest reading
   (`EncodeRun.js:373–375`). Its first reading's baseline is
   `#lastReadingEnd = { filmEndSeconds: startSeconds, workingMs: 0, … }`, set
   when the run is built (`EncodeRun.js:329`), and `#measureSpeed` divides the
   film from that baseline to the piece's end by the working time from it
   (`EncodeRun.js:784–792`). That baseline was set by torrent-tv/meta#414
   (`openspec/changes/speed-reading-from-closed-pieces/design.md` §3.1: "the
   run's start for the first").
5. Confirmed. The JSDoc of `#noteOpen` says "the run's own where it closed two
   pieces, else the output's newest reading, which is taken between two closed
   pieces of a run too" (`EncodeRuns.js:1452–1456`; issue `:1424–1426`), and the
   header of `run-open.js` says "THE SPEED IS A MEASURED ONE, between two closed
   pieces" (`run-open.js:12`). Neither holds since #414: the code does not test
   that the reading came from a closed piece.

### 1.2 Further facts

6. The output's window holds every reading of every run, first readings
   included: `onSpeedMeasured` → `this.#speedReadings.note(session, reading)`
   (`EncodeRuns.js:1315–1316`), and `SpeedReadings.note` keeps any reading with
   `speed > 0` (`SpeedReadings.js:33–53`). So in the census state the fallback
   of fact 4 holds only first readings too.
7. The host's learned speed is fed by the same first readings:
   `noteRunSpeedMeasured` → `EncodeCost.learnFrom(session, run)`
   (`services/server/wire-outputs.js:324–326`), which sets
   `state.lastAloneSpeed = speed / left` from `run.speedReading.speed` with no
   test of the baseline (`services/encode/quality/EncodeCost.js:942–988`).
   `speedForOutput` answers `lastAloneSpeed` first (`EncodeCost.js:445–455`),
   and `#pictureCostOf` answers `lastAloneSpeed`, then `observedAloneSpeed`,
   then the startup benchmark (`EncodeCost.js:386–416`).
8. Two host speeds are measured at startup, before any run, and no run reading
   enters them: `copySpeedX`, ffmpeg's progress read as a slope "so the process
   starting is outside the figure" (`services/encode/hwaccel.js`,
   `benchmarkCopySpeed`, JSDoc), passed to `EncodeCost` as `host().copySpeedX`
   (`wire-outputs.js:787`, `:952`); and the picture benchmark applied through
   `canSustainOutput` (`EncodeCost.js:399–415`).
9. 219 `first speed reading` lines in the census log, one per run that published
   a piece (`EncodeRun.js:797–803`); no run of the copied video output closed a
   second piece (fact 3), so no reading of that output in the census window has
   a closed piece as its baseline.

## 2. Cause (5 Whys)

1. Why does every copied input hold one segment? Its target is
   `rate × open = 0` bytes (facts 1, 2), so the first probe past the first piece
   is refused by the target.
2. Why is the open 0? Each run notes about 0 s (77 runs) or nothing (48 runs),
   and the median of the noted opens is 0 (facts 2, 3).
3. Why about 0? For a run that closed one piece, `run.speedX` is its first
   reading: film `F` of that piece over the working time `W` from the run's
   build to the piece's close (fact 4). Then `pieceSeconds / speed = F / (F / W)
   = W`, and `open = (firstNamedMs − waitedMs)/1000 − W`. Both terms are the
   time from the run's start to the first piece less its input waits, so the
   difference is the gap between the build and the spawn plus the difference
   between the two ways the waits are counted (`RunClock` input waits versus
   `OriginalInput.waitedBefore`): about 0, of either sign. The census shows
   both signs: 77 at 0.00 s, 48 negative.
4. Why does `#noteOpen` use a reading that spans the start? A reading carries
   no statement of its baseline, and `#noteOpen` takes `speedX > 0` as "measured
   between two closed pieces" (fact 5). Since #414 the first reading of a run
   spans its start (fact 4). The fallback window holds the same first readings
   (fact 6).
5. Why does it not recover? A one-piece stretch makes a one-piece run, whose
   only reading is a first reading, which yields an open of 0 again: a fixed
   point.

**Root cause**: a speed reading does not state whether its baseline is a closed
piece or the run's start, so `#noteOpen`, which needs a speed that excludes the
open, takes a reading that contains it, and the open comes out 0 by algebra.

## 3. Decision

### 3.1 Which reading measures a piece's encoding without the open

A reading whose baseline is the close of an earlier piece of the same run:
both its film and its working time start after the input was opened
(`EncodeRun.js:784–796`: after the first reading the baseline moves to the
close of the piece just measured). A run's second and later readings are such
readings; its first is not.

### 3.2 What to use when the run closed one piece

In this order, the first that exists:

1. **The run's own** newest reading, when it came from a closed piece.
2. **This output's** newest reading in the speed-readings window that came from
   a closed piece (another run of the same output, same material and settings).
3. **This host's startup speed** for the output's kind: `copySpeedX` for an
   output that copies its picture, the startup benchmark prediction for one
   that re-encodes it (fact 8). Not `speedForOutput`: its first answer,
   `lastAloneSpeed`, is learned from first readings (fact 7) and would carry the
   open back in. In the census state only this third speed exists (fact 9).

With none of them, no open is noted and the open estimated before stands
(`RunCosts.openOf`: earlier own opens, else the startup `firstByteWaitSec`).

### 3.3 What keeps the loop from forming again

The open is `time to first piece − piece / speed`, and none of the three speeds
of §3.2 has the run's own start in its working time. So the subtraction no
longer cancels to 0 for a one-piece run, and an open of 0 can come only from a
run whose real open is 0. The selection is a pure function of the readings'
own statements, tested on its own (AC-1).

### 3.4 Bias of the startup fallback (assumption, marked)

Assumption: `copySpeedX` is at least the speed of a real copy run, since it
writes to `-f null` from a local clip (`hwaccel.js`, `measureCopySlope` args)
while a run writes segments and reads its input through a pipe. If so, an open
computed with it is too long by at most `piece / realSpeed − piece / copySpeedX`
and never above the time to the first piece. Measurement that settles it: on the
HA host, for one copy output, compare the `opened in` value of a run whose
speed is `measured by this run between two closed pieces` with that of a
one-piece run using `this host's startup measurement`, from the same log.
Nothing below depends on the direction of the bias.

### 3.5 Changes, in order (for the implementer)

1. `services/encode/EncodeRun.js`, `#measureSpeed` (`:774–806`): add
   `fromClosedPiece: !first` to `#speedReading` (`first` is already computed
   before the assignment, `:791`). Add the field to the JSDoc of the
   `speedReading` getter (`:378–385`), of `#speedReading` (`:208`) and of
   `onSpeedMeasured` (`:245`): true when the reading's baseline is the close of
   an earlier piece of this run, false for the run's first reading, whose
   baseline is the run's start and whose working time contains the open.
2. `services/encode/SpeedReadings.js`, `note`: copy `fromClosedPiece` into the
   sample when it is a boolean; add it to both typedefs.
3. `services/encode/quality/EncodeCost.js`:
   - extract the benchmark branch of `#pictureCostOf` (`:399–415`) into
     `#benchmarkSpeedOf(session)` returning a speed (0 when not derivable);
     `#pictureCostOf` uses it as before (`speed > 0 ? 1 / speed : 0`);
   - add `startupSpeedForOutput(address)`: over `this.#outputs.outputsOn(address)`,
     for a session with `spec.transcodesVideo` the first `#benchmarkSpeedOf > 0`;
     otherwise `Number(this.#host().copySpeedX)` when finite and > 0; else 0.
     JSDoc: measured at startup, before any run; no run reading enters it, so it
     never contains an open (design §3.2). `speedForOutput` keeps its behaviour.
4. `services/encode/run-open.js`: add and export
   `openSpeedOf({ runReading, outputReadings, startupSpeed })` returning
   `{ speed, source }` with `source` one of `"run"`, `"output"`, `"startup"`,
   or null, by §3.2: `runReading?.fromClosedPiece === true && runReading.speed > 0`;
   else the last element of `outputReadings` (measurement order) with
   `fromClosedPiece === true && speed > 0`; else `startupSpeed > 0`. Rewrite the
   file header's "THE SPEED IS A MEASURED ONE" paragraph to say which readings
   qualify and why the first reading does not (fact 4, §2 step 3), keeping the
   r41 history.
5. `services/encode/EncodeRuns.js`, `#noteOpen` (`:1466–1490`): replace `:1470`
   with
   `openSpeedOf({ runReading: run.speedReading, outputReadings: this.#speedReadings.windowOf(session), startupSpeed: Number(this.#host.encodeCost?.startupSpeedForOutput?.(session.outputKey ?? "")) })`;
   pass `speed: chosen?.speed ?? 0` to `runOpenOf`. Rewrite the JSDoc
   (`:1450–1465`) to state §3.2. The log lines are §3.6.
6. `docs/playback-start-forecast.md:124–130`: add that a reading states
   `fromClosedPiece`, and that the open of a run (`run-open.js`) uses only
   readings with `fromClosedPiece: true`, else the startup speed.
7. `.changeset/fix-ttv-481-open-measurement.md`: `"@torrent-tv/proxy": patch`,
   a plain description a viewer understands, simple and as short as possible, e.g. "A copied track is again prepared in
   stretches longer than one segment where the measured open allows it, instead
   of starting the encoder once per segment."
8. Before the commit: `grep -rn "two closed pieces" services docs` and correct
   every sentence that the change makes untrue.

### 3.6 The line that shows on the HA host whether it worked

The existing `opened in` line gains the speed's source:

`encode input of run #A..#B on <output>: opened in <s>s (first piece named at
<ms>ms, <film>s of film at <x>x, speed <source>[, <ms>ms of it waiting …])`

with `<source>` one of `measured by this run between two closed pieces`,
`of this output between two closed pieces`, `of this host at startup`.
The `open not measured` line keeps its text, with the no-speed case reading
`no speed measured between two closed pieces and none at startup`.

Field pass (AC-3): a copy output's `opened in` lines read more than 0.00 s and
its `encode input selection` lines show `"targetBytes"` > 0 and
`"openSeconds"` > 0.

### 3.7 What the viewer gets, with the census numbers

The stretch is longer than one piece when `rate × open ≥` the bytes of the
first two pieces. For pieces #37–#38 (21902880 bytes, census line 7) that needs
an open of 5.04 s at that line's rate of 4344.67 bytes/ms, and of 1.02 s at
21480.52 bytes/ms, the rate of 125078 of the 125845 selection lines. The time
to a first piece of these runs is 0.48–10.37 s, median 1.84 s (fact 3), an
upper bound on the open. So whether a run gets two or more pieces on that host
depends on the real open, which is unknown until the fix measures it; the field
check reads it. Each run of more than one piece saves one start for the viewer
(1.09 s on that host, issue "Problem") per extra piece.

## 4. Principle

A measurement must not be computed from a quantity that contains it: the open
is a difference, and the subtrahend must be measured over an interval that
excludes the open, or the difference is identically zero. Each reading carries
its own provenance (its baseline), and each consumer selects by provenance; the
run owns the reading and its statement, and no consumer infers it.

## 5. Alternatives

| | Change | What the viewer gets | Cost | Undo | Verdict |
|---|---|---|---|---|---|
| A | Reading states `fromClosedPiece`; open uses run, output, then startup speed (§3) | an open measured on every run, so `targetBytes` > 0 and stretches as long as `rate × open` allows | 5 source files, one pure function | revert the commits | chosen |
| B | Move the first reading's baseline back off the run's start | one-piece runs lose their only reading, which the forecast and the copy price are learned from; before #414 a one-piece copy run read 0.02x and the copy was refused on an idle machine (`speed-reading-from-closed-pieces/design.md` §1, table rows 176 and 12396) | changes the forecast's input | revert | rejected: reopens #414 |
| C | Measure the open directly from ffmpeg's first `-progress` report | an open with an error up to the progress period; the product runs do not set `-stats_period` (`services/encode/source-command.js:77`; only the startup benchmark sets it, `hwaccel.js:1829`), so ffmpeg's documented default of 0.5 s applies, comparable to the 1.09 s being measured | new event path in `EncodeRun` | revert | rejected: error of the order of the quantity |
| D | Note no open when the run has no reading from a closed piece | on HA every run is one piece (fact 3), so no open is ever measured and `openOf` stays on the startup `firstByteWaitSec`; AC-3's `opened in` lines never appear | smallest | revert | rejected: leaves the output unmeasured |
| E | Fall back to `speedForOutput` | its first answer is learned from first readings (fact 7), so the open returns to about 0 | small | revert | rejected: same cause |

## 6. Out of scope

- How the encode plan prices a start (torrent-tv/meta#478).
- The sizing rule `rate × open` itself (§3.7 reports what it gives).
- Whether `EncodeCost.learnFrom` and the forecast should use first readings
  (fact 7): they price a run including its start, which is a different question.
