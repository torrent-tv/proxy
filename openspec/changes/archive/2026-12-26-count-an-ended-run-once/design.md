# Design: count an ended run once

## The cause

A machine's reading takes the encoders' processor time from two places: the counter of each live run (`/proc/<pid>/stat`), and for ended runs the time the kernel booked for this process's ended children (`cutime`, `cstime`). `encoderCpuBetween` takes off the booked time what the
previous reading had counted of the run. A run told to stop leaves the first place at once (`EncodeRun.isAlive`) and enters the second when its process has exited. A reading in between is incomplete and rightly keeps the availability. But it became the previous
reading of the next one, had nothing counted for the run, and so the next one charged the run's whole life.

The log of 2026-12-26 (soundtrack run #55 to #69, told to stop at 10:04:20.800, 21.82 s of processor in all):

| reading | over | line | share for encoders |
|---|---|---|---|
| 10:04:16.466 | 6.3 s | `ffmpeg=30%`, `system=99%` | 31% |
| 10:04:22.153 | 5.1 s | `ffmpeg=at least 0% (a run was not read; availability kept)`, `system=99%` | 31%, kept |
| 10:04:25.960 | 4.4 s | refused `process=120%`; `ffmpeg=n/a`, `system=90%` | 10% |
| 10:04:31.537 | 5.5 s | `ffmpeg=22%`, `system=96%` | 26% |

The 10% is a second fault: `availableShareFrom` takes an encoder share it was not given for 0 and says `known`.

## The rules

1. **A stopping run is read.** `EncodeRuns.runsOf` names every run whose process is there: live, told to stop or suspended. Each is read like a live run. A disposed output is no longer named, so `HostLoad` also asks the runs of its last reading whose process is still there. It does work and it is ours.
2. **The booked time is read before the counters.** A run whose process is gone when its counter is read was then booked either before that reading of the booked time, and nothing is missing, or after it. In the second case its time is not in the reading. `/proc/stat` is read together with the counters: a stall of the main loop between them would put the same work over another interval.
   A run whose counter was read was not booked when the booked time was read, so no reading holds a run twice.
3. **A reading in which such a time is missing is not a baseline.** The reading before it stays the one to compare with, so the next interval covers both.

How long that can last: Linux books a child's time in the wait that removes the process, before its `/proc` entry goes, so a run found gone is in the booked time of the next reading, which begins later. One reading, unless another run meets the same moment in the next.
No count or time is chosen. The two cases that could last:

- **A process that does not exit.** `stop()` sends `SIGTERM` and nothing after it, so this can last. Its counter can be read, so the reading is complete by rule 1.
- **A run never read**, alive before the previous reading and not in it. This is incomplete but nothing is missing from the booked time, so rule 3 does not hold the baseline: the next reading has the run in both. If it ends unread, its whole time falls into one interval and rule 4 takes a share over the machine.

Where a host gives no booked time nothing is held, as it would never come.

4. **A refused encoder share says nothing about the machine.** With a known availability it stands. With none, or an unknown one, the availability is unknown and the start forecast names it (`processor-allocation-unavailable`). A refused system share is unknown, as now.

Equal times: once the last counter of a stopped run is read, its booked time less that counter is 0 up to the rounding of the sum, and -7e-15 is not a missing time. The allowance is the rounding itself, `Number.EPSILON` times the booked time for each term.

**Found while trying it:** an unread run in the second reading after the start, before any availability is set, makes the line's writer throw. No saved log has it; it is corrected here, as rule 3 meets the same line.

## Tried in the real `HostLoad`

A scratch copy with fake readers made of the log's figures. What the soundtrack run had used at 10:04:16 is not in the log: 19.12 s is 21.82 less 4.8 s at the 0.56 cores of its last cost line. The picture runs' own time is left out (0.97 s is stated for one of them).

| reading | now | the process gone at 10:04:22 | the process still there |
|---|---|---|---|
| 10:04:16 | 0.31 | 0.31 | 0.31 |
| 10:04:22 | 0.31 kept | 0.31 kept | 0.1424, `ffmpeg=13%` |
| 10:04:25 | 0.10, refused at 124% | 0.1241 over 9.5 s, `ffmpeg=7%` | 0.1028, `ffmpeg=0%` |
| 10:04:31 | 0.2559 | 0.2559 | 0.2559 |

## The saved readings

225 readings in the logs have an unread run and a reading after them. 152 of them also have a complete reading before; for these the share over both intervals is bounded: at least what the system left idle, at most that and the encoders' share of the reading before.

| reading after | share before | said now | bounds of the corrected share |
|---|---|---|---|
| ttv-255-live, 09:18:40 | 62 | 23 | 12 to 73 |
| ttv247-ac22, 06:51:05 | 62 | 6 | 4 to 65 |
| ttv247-ac22, 06:56:26 | 63 | 36 | 15 to 75 |
| ttv263, 10:04:25 | 31 | 10 | 5 to 35 |
| ttv247-ac36, 10:33:47 | 35 | 71 | 41 to 66 |
| ttv247-ac36, 11:01:19 | 71 | 13 | 8 to 37 |

(per cent; the 6 refused.) Of the 146 not refused 72 lie within the bounds and 74 above them, by up to 64 points: there the ended run counted twice made the machine look freer than it was. None lies below.

The start forecast of 38e2f60f replayed on 110 saved starts and seeks with the share and prices of their lines: 37 lines in 12 of them rest on such a reading. With the upper bounds one start time changes for the better (this seek) and one by 2.8 s for the worse; with the lower bounds three change for the worse, among them a start from 0 to 27.6 s. All others stay.

## What stays

**The wait of this seek.** The corrected share is low as well. The stated wait by the share, the same replay: 453 s at 0.1028, 40 at 0.1241, 27 at 0.1424, 13 at 0.2, 12 at 0.2559, 11 at 0.31; the least wait was 13.4 s. The 19.1 s of the first analysis came from keeping 0.31 because the reading was refused; read rightly it is not refused.
The share for encoders is what is idle and what encoders used. In those seconds hardly any encoder ran and other work had filled the machine to 90%; with two encoders again the next reading said 26%. So a reading with no encoder can say less than an encoder would get. How often is not known: the logs have 28 readings with encoders at 2% or less on a system busy at
60 to 85% followed by one with encoders at work, and there the share changes by 4 points in the median, 17 up and 7 down; none on a busier system. This needs its own measurement and change.

**A run that starts and whose output is disposed between two readings.** No list names it, so its counter is not read while its process ends: that reading can say 0.10 where 0.40 is due. Its time is counted once it is booked.

**Another child's time.** The booked time is that of every child of the proxy, a probe or a sound measurement too. Booked in the same interval, it can cover a missing encoder's: the reading then counts as complete and is compared with. The sum over the two readings stays right, its split between them does not.
