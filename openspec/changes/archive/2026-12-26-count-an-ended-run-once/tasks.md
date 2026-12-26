# Tasks: count-an-ended-run-once (torrent-tv/meta#263, parent #185)

Spec `host-load-availability`, `design.md`.

## Acceptance criteria

All on the real `HostLoad` with fake readers, 4 cores, `/proc/stat` seconds of 4 per second of the interval. "Red" is what f26ce1fc gives. A run is an object with `process.pid`, `startedAt` and `isStopping`; a reader answers null for a process that is gone.

| id | criterion | check |
|---|---|---|
| AC-1 | The seek of 2026-12-26, the process gone and not booked. | Readings of 6.3, 6.3, 5.1, 4.4 and 5.5 s, busy 0.99, 0.99, 0.99, 0.90, 0.96. Run 55 is at 15.56 and 19.12 s in the first two, the booked time 100 and 104. In the third it is stopping, its counter null, booked 104. In the fourth run 478 began 0.4 s before it and is at 0.05 s, booked 125.82. In the fifth run 480 began 0.5 s before it and is at 0.3 s, booked 130.32. `forEncoders` from the second on: 0.31, 0.31, 0.1241, 0.2559, and no refused reading (red: 0.31, 0.31, 0.10, 0.2559 and `process=124%`) |
| AC-2 | The same with the process still there. | In the third reading the counter of run 55 is 21.82: 0.31, 0.1424, 0.1028, 0.2559; the third line has no `a run was not read` (red: 0.31, 0.31, 0.10, 0.2559) |
| AC-3 | Two runs end together. | Readings of 5 s, busy 0.9. Runs at 10 and 30, then 12 and 33 s, booked 0; both gone, booked 0; then booked 47: 0.35, 0.35, 0.15 (red: 0.35, 0.35, 0.10, refused at 235%). One gone and booked at 13, the other stopping and read at 34, then booked 47: 0.35, 0.20, 0.10 (red: refused at 170%) |
| AC-4 | A run already counted in full is not counted again. | Its last counter 21.82 read while it stops, booked 100; then gone, booked 121.82, busy 0.5: `forEncoders` 0.5 and `ffmpeg=0%`, no refused and no unread reading (red: `process=109%`). The pure function: 0 seconds, `complete` |
| AC-5 | A reading always completes. | A stopping run whose process never exits, its counter 10, 11, 12, 13: each of the three readings is complete, 0.15. A run alive before the readings and never read: incomplete when it first can be read, complete in the next, and that one covers one interval. A host without a booked time: nothing is held |
| AC-6 | A refused encoder share. | Counter 1, 5, 30, 34, busy 0.9, 5 s: 0.30, 0.30, 0.30, the warning ends `(process=125%); the last availability stands` and the line has `ffmpeg=n/a (refused; availability kept)` (red: 0.10). Counter 1, 26, 30, none before: `leftKnown()` null and `host-load: availability unknown (process=125%)`, then 0.30 (red: 0.10). A system share refused with it: unknown |
| AC-7 | The booked time is read first. | A reader of the counters that is asked before the booked time has answered fails the test (red) |
| AC-8 | An unread run before any availability. | The second reading after the start is incomplete: the tick does not throw, its line says `available=n/a for-encoders=n/a` and `leftKnown()` is null (red: `Cannot read properties of undefined (reading 'share')`) |
| AC-9 | A run first seen in a reading that did not become the previous sample. | Run 11 at 10, then 11 s, booked 100; 11 gone and unbooked while run 12 reads 1 s; then 12 stopping at 2 s, booked 112: 12 is read, `forEncoders` 0.175 (red: 0.125) |
| AC-10 | A refused `iowait` share alone. | The availability is computed from the other two and the warning does not say that it is unknown (red: `availability is unknown until the next one`) |
| AC-11 | Encoders suspended while none runs. | A run read at one tick and suspended from the next on: each later tick is complete, covers its own 5 s and sets the availability (a code that asks only for stopping runs keeps the old one, `over=` 5, 10, 15 s); also a run spawned and suspended between two readings: 6 s used, `forEncoders` 0.40 (red: 0.10) |
| AC-12 | The counters are asked for together with `/proc/stat`. | With the booked time answered, both are asked for before either answers. A loop stall of 300 ms between two reads in every second reading leaves the share of an encoder at 0.400 (red: 0.418 and 0.382) |

## Tasks

1. [x] Test writer: AC-1 to AC-12 marked `todo`, each red one shown red, in `host-load-availability.test.js` and `encoder-cpu.test.js`.
2. [x] Implementer, `encoder-cpu.js`: `encoderCpuBetween` also returns `awaitsEnded`: runs of the previous reading are gone, both booked times are known and did not go back, and the booked time is less than what was counted of them. A difference within `Number.EPSILON` times the booked time for each term of the sum is 0. The file comment says both.
3. [x] `HostLoad.js`:
   1. `#sampleMachine(runs)` is given every run whose process is there, live, stopping or suspended (`EncodeRuns.runsOf` through the port), and adds those of the last reading whose output is gone and whose process is still there; reads the booked time, then `/proc/stat` and the counters together. A sample's `runs` keep the run and its `startedAt`. A stopping run is not counted in `encoders=`.
   2. `#reportMachineOnce` and `#learnIdleAvailability`: with `awaitsEnded` the previous sample stays `#machineSample`.
   3. `#setAvailability`: a refused `process` share with a system share keeps a known availability, else makes it unknown; the warning ends accordingly.
   4. `#sayMachine`: `ffmpeg=n/a (refused; availability kept)`; `n/a` for an availability nobody has set yet.
   5. The runs of the last reading taken are kept whether or not it became the previous sample: a disposed output is no longer named while its encoder still ends.
   6. The warning of `#setAvailability` says what became of the availability: kept, unknown, or neither.
   7. The comments of `hostAvailability` and `#machineSample` say when they are older than the last reading.
4. [x] Changeset (patch): "After a seek the proxy no longer misjudges how much of its computer an ended encoder used."
5. [x] The change is archived in the commit that completes it; the main specification and the docs already have the rules.

## Existing tests that change

None. The 9 affected files (111 tests, no torrent code among their imports, run through `refuse-torrent.cjs`) pass on f26ce1fc and on a scratch copy with this code: `encoder-cpu`, `host-load`, `host-load-availability`, `available-share`, `processor-bound-shares`, `processor-budget`, `one-budget`, `units`,
`one-way-median-and-units`.

## Test plan

Scope and high risk: the share of the machine the start forecast, the encoders' plan and the quality offer divide. Level: unit. Out of scope: what an encoder would get on a full machine. Mutations to kill: the baseline always or never replaced, stopping runs not read, the counters read before the booked time, the rounding allowance removed, a refused share taken as 0, kept with none before.

Run, one file at a time or both, no real torrent:
`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/host-load-availability.test.js test/no-torrent/encoder-cpu.test.js test/no-torrent/host-load-wiring.test.js`.

| AC | red on f26ce1fc (`todo`) | green before the code (unmarked) |
|---|---|---|
| 1 | the seek with the process gone: its shares; its fourth line; a run gone beside a live one (0.8 for 0.175); `awaitsEnded` for an end not booked, and booked one tick short | |
| 2 | the seek with the process there; a stopping run beside a live one | |
| 3 | both runs gone; one gone and one stopping; the rounding of a sum over two runs | |
| 4 | `process=109%`; the pure function | |
| 5 | a stopping run that does not exit; `awaitsEnded` false without a booked time, with one that went back, for a run never read | a run never read; a host without a booked time |
| 6 | the share, the warning and the line after a known one; the idle path; none before; unknown before | a system share refused with it |
| 7 | the order of the calls | |
| 8 | a running encoder; no encoder; the end booked at the third reading (`TypeError` in all three) | |
| 9 | red on 18df0d08, a run first seen in a skipped reading: no live run after (0.125 for 0.175); a live one beside it (0.15 for 0.2); a second skipped reading (0.1167 for 0.1667) | |
| 10 | red on 18df0d08: the warning of a refused `iowait`, after a known availability and with none before | |
| 11 | red on a copy that asks only for stopping runs: several suspended runs, one resumed, one that exits while suspended | on 354ccc99, unmarked: the same; a suspended run beside a running one is asked once |
| 11 | red on 485b857c, a run spawned between two readings: suspended with none running (0.10 for 0.40); told to stop with none running (0.10 for 0.40) and beside a live one (0.15 for 0.45). The fake gives `runsOf` beside `liveRunsOf` | |
| 9, 11 | | on 8823a2ba: the wiring names a stopping run through `EncodeRuns.runsOf` (`host-load-wiring.test.js`); a run of a disposed output, with no machine line while nothing is watched; a process number a new run has; a host that names live runs only; the cost line's output, stretch, kind and price |
| 12 | red on 28b4d077: the order of the asks; an encoder at 0.400 with 300 ms stalls 6.6 s apart (0.418 and 0.382); one at 3.9 of 4 cores 6.3 s apart (refused, then 0.929). The fake's readers take their values when asked | the ended-children time before any counter (AC-7) |
| 9, 10 | | the cost line of a carried run; the runs asked for after a failed reading; the warning of a refused system share |

In the `todo` tests of `encoder-cpu.test.js` for AC-5 and for an end not booked the red is the missing `awaitsEnded`.

The fake keeps one run object for each process, with `isStopping`, as an `EncodeRun` is one; a run left out of a reading has exited. Readings added before those the criteria name, so that an availability is known and the red is the criterion's own:
a counter of 9 s before the 10 of AC-5, and of 19 and 20 s before the 21.82 of AC-4. The fifth reading of the seek has no run #478: its time is in the 130.32 booked.
