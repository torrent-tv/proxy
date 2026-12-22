# Design: forecast-inputs-known (torrent-tv/meta#239, field check of 2026-12-22)

Code anchors are proxy `origin/main` 5799eea9. Field facts are from
`/Users/silentimp/Work/torrent-tv/logs/meta239-ha-field-20261222T0843Z/` (proxy 2.108.46, server 0.69.5, film
`c0930.com_chijyo0073.wmv`), as read in meta `research/diagnosis-ttv239-ac9-round2-2026-12-22.md` (the diagnosis).

## 1. Facts

1. `services/viewer/resource-schedule.js:362-366`: a capacity share that is not finite names
   `processor-allocation-unavailable`, term `capacity`. `services/server/ViewerRequests.js:1639`: the share is
   `processor.leftKnown()`; `services/encode/ProcessorBudget.js:77-80`: null unless `HostLoad`'s reading has
   `known: true`.
2. `services/encode/quality/HostLoad.js`: two samplers of the same `/proc/stat`. `#learnIdleAvailability` (580-606) keeps
   `#idleAvailabilitySample` and, on its first sample, sets `hostAvailability = availableShareFrom({})`, `known: false`
   (587-591). `#reportMachineOnce` (783-899) keeps `#hostLoadSample`; its first sample returns without setting
   availability (864). Entering the idle path drops the running sample (797), entering the running path drops the idle
   one (801). So the first reading after each switch has no baseline, and `known: false` stands for a tick.
3. `HostLoad.js:743-752`, `services/encode/available-share.js:84-88`: a rejected reading gives `known: false`.
   `services/encode/host-load.js:153-185` (`shareOfMachine`): every share is `Δ / (Δwall × cores)` with
   `Δwall = after.takenAt - before.takenAt`. `HostLoad.js:848`: `takenAt: Date.now()` is taken after
   `await Promise.all([readSystemCpu(), ..., per-pid reads])`, so it is not the moment `/proc/stat` was read. The system
   reading (`readSystemCpu`, `host-load.js:43-60`) holds `busySeconds`, `idleSeconds`, `iowaitSeconds`: with them the
   interval `/proc/stat` itself covers is known.

## 2. Decisions

### 2.1 Commit 1: shares over the interval `/proc/stat` states

`shareOfMachine(before, after, cores)` computes `machineSeconds` from the two `system` readings when both are present:
`Δbusy + Δidle + Δiowait`, the seconds the machine's own counters advanced between the two reads, instead of
`elapsedSec × cores`. The system, iowait and process shares divide by it. When either reading has no `system` (a host
without `/proc`, or a test's `system: null`) the process share keeps `elapsedSec × cores` as today and `systemShare`
and `iowaitShare` stay null. A `machineSeconds` that is not positive gives `null` like a non-positive `elapsedSec`.
`elapsedSec` stays `Δwall`: it is the printed `over=` and the tick allowance's interval, and the allowance
`1 / (CLOCK_TICKS_PER_SECOND × elapsedSec)` and the rejection rule are unchanged. `readSystemCpu` is unchanged: the
diagnosis proposed a new `totalSeconds`; it is the sum of three fields the reading already holds, so a new field would
be a second copy of one fact.

After this change a system or iowait share can be rejected only when a counter goes back (a share below 0 beyond the
allowance): the divisor contains the numerator, so the share cannot exceed 1. A process share beyond 1 can still be
rejected.

Principle: a ratio of two counter deltas whose numerator and denominator come from one read (the same `/proc/stat`
line) carries no clock error; the previous divisor (a clock read after unrelated awaits) did.

Worked figures, 4 cores, two readings with `takenAt` 4.5 s apart: `busy +4.85 s`, total `+19.4 s` (4.85 s of each core)
gives system 0.25; the old divisor gives 4.85 / 18 = 0.269. The field case: `busy +19.2 s`, total `+19.4 s` gives
0.9897 and no rejection; the old divisor gives 19.2 / 18 = 1.067, the logged `system=107%`.

`proxyShare` in `HostLoad.#setAvailability` (the proxy's own CPU over `elapsedSec × cores`) is not changed: it is not
part of `known` or of the rejection, and the diagnosis names no fault in it.

Assumption (A1b of the diagnosis): the 22 readings rejected in torrent-tv/meta#537 have this cause. Settled by AC-27
(a lagged `takenAt` reproduces `system=107%` and no longer rejects) and, in the field, by 0 `ignored a reading` lines
(AC-35).

## 3. Alternatives and their cost

| Question | Chosen | Rejected, with the reason |
|---|---|---|
| Processor share | read both numerator and denominator from `/proc/stat` | keep wall time and widen the rejection allowance: a chosen threshold, and a wrong divisor still biases every reading by the lag (the field counters read 1.067 where `/proc/stat` itself says 0.990: 8 % high) |

## 4. Docs

Commit 1: `docs/logs.md`, a new section "Host-load lines": no document describes the `host-load:` lines today
(`git grep -n -i "host.load" -- docs` finds one unrelated sentence, `encode-architecture.md:992`). It lists the machine
line (`HostLoad.#sayMachine`: `ffmpeg=`, `proxy=`, `system=`, `iowait=`, `over=`, `available=`) with the divisor of
2.1 and the `ignored a reading` warning. `docs/encode-architecture.md` is read
for any sentence that states the old divisor and changed with it.
