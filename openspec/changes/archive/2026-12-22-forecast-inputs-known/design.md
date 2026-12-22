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
4. `services/encode/memory-ledger.js:146` (whole claim) and `:154` (shared claim): the room is
   `allowedBytes - held` (capped by `capacityBytes`). `EncodeInputs.js:296-302` (`memoryOf`) states
   `allowedBytes: this.#allowed`; `:189-194` (`allow`): `#allowed` is what `MachineBudget` last gave.
   `MachineBudget.js:230` divides with `divideAllowance`; `allowance.js:107-109`: when every want fits, each claimant
   gets exactly its want. `resource-schedule.js:262-274`: an admission waiting with nothing left to release names
   `encoder-memory-release-unknown`. `memoryOf` is read by the forecast only (`ViewerRequests.js:1633`); the real
   admissions read `#allowed` (`EncodeInputs.js:739-740`, `:855`).
5. `services/viewer/request-demand.js:31` lists `STOPPED` as a known state; the release branches (`:480-513`) have no
   branch for it, so it reaches `:513`, `request-release-unavailable`. `ViewerRequests.js:1147-1148`: a report counts
   only when its capture's generation equals the proxy's current generation (`generationOfRequest`), which
   `requestSeek` sets through `viewer.assignments.statedGeneration(generation)` (`ViewerRequests.js:666`;
   `Assignments.js:160-167`).
6. Server `public/domain/seek-position.js:11-21` and `torrent-session.js:323-331`: a seek calls `stopLoad()`, awaits
   `reportSeek` (which raises the viewing generation before it sends `/seek`), then `startLoad(target)`. While the page
   waits for the answer its reports carry the new generation and `STOPPED`. Other `stopLoad()` callers
   (`hls-load-control.js:8,15,22`, `loading.js:5025`) leave the same state for other reasons.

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

### 2.2 Commit 2: one machine sample

`HostLoad` keeps one previous sample, `#machineSample`, for `#reportMachineOnce` and `#learnIdleAvailability`. A tick
builds the same sample on either path (`takenAt`, `system`, `endedChildren`, `byPid`, `startedAt`, `runs`,
`proxyCpuSeconds`, `processor`; `byPid`, `startedAt` and `runs` empty when nothing runs), stores it, and computes the
share from the previous tick's sample whichever path that tick was on. `encoderCpuBetween` already counts a run that
started or ended between two samples through its start time and the ended-children time (`encoder-cpu.js`, header),
so an interval that crosses a switch is read as any other. The cross resets (`#hostLoadSample = null` at 797,
`#idleAvailabilitySample = null` at 801) go; `#idleLoadSample = null` (800) is the torrent thread's base-draw sample,
a different fact, and stays. A tick with no previous sample (the first ever) leaves `hostAvailability` as it is: unset
before any reading, so `leftKnown()` is null.

What stays as it is: the idle path's logging (a machine line only while an output is watched) and its return value
`nothingEncoding`; the running path's treatment of an incomplete encoder reading (availability kept, the line says so,
`HostLoad.js:888-893`), and the idle path's use of the lower bound (`encoders?.seconds ?? 0`, `:598`). Unifying
those two treatments is a separate decision (it changes what an incomplete reading does on the idle path) and is not
made here.

Edge lines. `HostLoad` keeps the state of availability: undetermined (before the first share), unknown, known. Each
entry into `known: false` writes one info line, each entry into `known: true` after unknown writes one, and a state
that continues writes nothing:

- `host-load: availability unknown (<why>)`: `<why>` is the rejected readings of that share as `shareOfMachine` names
  them (`system=107%`), or, when none is named, `no reading of /proc/stat` when either sample has no `/proc/stat` reading,
  `the readings' clock did not advance` when both were read and the wall time between their `takenAt` is not positive, and
  `/proc/stat counters did not advance` when their machine seconds are not positive. The machine seconds have one owner, `shareOfMachine`, which `HostLoad` receives from its host; with both readings
  present its null answer is one of the two causes, told apart by the readings' `takenAt` alone, so `HostLoad` keeps no
  copy of the formula and imports nothing from `encode/host-load.js`. An encoder count that is not complete leaves the
  availability as it is, on the idle path as on the running one, and the machine line, where one is written, says
  `(a run was not read; availability kept)` on both.
- `host-load: availability known again after <s>s`: `<s>` is the seconds, one decimal, since the unknown line.
- `host-load: availability known`: the first determination, when it is known.

The first determination being unknown writes the unknown line, so a host without `/proc` says why its processor input
is unknown. The lines go through the logger beside the existing `host-load:` lines and are said once per edge, not per
tick (AGENTS.md, Engineering judgement: log state changes at their edges).

Principle: one owner for one fact (the previous reading of the machine had two); a state machine with its edges logged.

Assumption: the tick moments of the switch (about 08:49:10.1 and 08:49:15.1) are inferred from the 5 s cadence,
because a first idle sample writes no line. AC-28 (running, running, idle, running, running, with fake readers) settles
the mechanism; the edge lines show it in the field.

### 2.3 Commit 3: the room the budget would grant

`MachineBudget` keeps each claimant's `wanted` in its last reading beside `held` and `allowed`
(`MachineBudget.js:230-240`). `grantableFor(name)` returns, for the resource of that claimant's last measured reading,
`max(allowed of the claimant, allowanceBytes - the sum of the other claimants' wanted)`, or null before a measured
reading or for an unknown name. It is the least the budget gives the claimant on its next ask, whatever it asks:
`divideAllowance` gives each claimant its want when the wants fit, so a want up to `allowance - others` is granted whole;
beyond that the claimant gets `allowance × want / (want + others)`, which is at least `allowance - others` because
`allowance × want - (allowance - others)(want + others) = others × (want + others - allowance) >= 0`. A claimant with a
`required` part is given that first and the rest divides the same way, so the bound holds for the rest; where the others'
required parts alone reach the allowance the bound is not above 0 and the claimant's own current share is returned.

`EncodeInputs` takes a constructor option `grantable: () => number | null` (default `() => null`).
`memoryOf().ledger.allowedBytes` is its value when finite, else `#allowed`. `wire-outputs.js`, beside `capacity`
(`:1174`), passes `grantable: () => parts.machineBudget.grantableFor("admitted encode inputs")`; the claimant name is
the one `services/storage/wire.js:99` registers, and one constant is to name it in both places. `memory-ledger.js`, the
schedule and every real admission (`#allowed`) are unchanged: the forecast reads the fact it needs (what the next ask
would be given), the admission reads what it was given.

Field figures (08:49:10.775): other claimants' wants 3 MiB (`media metadata` 0 MiB, `pieces in memory` 3 MiB of 3 MiB),
3826 MiB free; the next ask at 08:49:10.842 was given 76468 bytes held of 76468 allowed.

Kept result: `allowedBytes` is an input leaf the forecast reads; it changes with the other claimants' wants instead of with
`EncodeInputs`' own want. The rules of "A kept result is true of its stock while the room still holds it" apply to it
unchanged; the test writer runs the kept-result tests as a regression check.

Principle: a guaranteed share of a proportional division (a lower bound that is true whatever the claimant asks).

### 2.4 Commit 4: a seek-stopped stream's release

The page states why a stream is `STOPPED` (server change `stopped-for-seek-reported`, AC-33): a `STOPPED` stream entry
of `requestDemand.streams` carries `stoppedFor: "seek-restatement"` from the page's `stopLoad()` of a seek to its
`startLoad()`. The proxy owns the time it answered `/seek`.

- `requestDemandSnapshot` (`request-demand.js:100-118`): `streamOf` keeps `stoppedFor` only when it is
  `"seek-restatement"` on a stream whose state is `STOPPED`; any other value, or the field on another state, makes the
  snapshot malformed (null), as any other malformed stream does.
- `Assignments` (the owner of the viewer's generations, which already keeps when each generation was left) keeps one
  record `{ generation, at }` of the latest `/seek` answered; `requestSeek` writes it after
  `statedGeneration(generation)` (`ViewerRequests.js:666`) with `Date.now()`, for an integer generation not below the
  current one, replacing the earlier record; a seek of an older generation, arriving after a later one, leaves the record
  of the current generation as it is (found by the mutation pass, 2026-12-22: replacing it made the current
  generation's seek-stopped streams `seek-answer-unknown` until the next seek). It is read only when its generation is the current one, through
  `assignments.seekAnsweredAt(generation)`: the time in ms of that record when `generation` is the record's and the
  current one, else null.
- `ViewerRequests` passes `requestDemand.seekAnsweredAgeMs` (`now - at`, null when no record of the current generation
  exists) beside `receivedAtAgeMs` (`ViewerRequests.js:1384`); `playback-readiness.js:800-806` passes it to
  `demandJobsOf`.
- `demandJobsOf` (`request-demand.js:480-513`): a stream with state `STOPPED`, `stoppedFor: "seek-restatement"` and a
  finite `seekAnsweredAgeMs` is placed like a stream that asks next: the release is
  `{ kind: "released", at: -(seekAnsweredAgeMs / 1000) }`, with the stream's `sn` null and its own `required` fragment as
  for `IDLE` (the fragment is the required one of the stream). With `stoppedFor` and no seek answer of the current
  generation: `request-release-unavailable`, detail `seek-answer-unknown`. A `STOPPED` stream without `stoppedFor` keeps
  today's `request-release-unavailable`.
- The track's entry in the `demand` of the `playback readiness` line carries the stream's `stoppedFor`, so the field
  shows which streams took this rule (the line has no `streams` field; the entry's place in `demand` is the
  implementer's, the tests find it anywhere in the track's `demand`).

A report whose generation is not the proxy's current one is not counted (`ViewerRequests.js:1147-1148`), so a counted
`seek-restatement` report always has a seek record of its generation unless the seek carried no integer generation:
that case is the `seek-answer-unknown` detail.

Kept result: `stoppedFor` is a leaf of the page's report the forecast reads and an event of the viewing, so it is a
mark. `seekAnsweredAgeMs` is a clock age of an identified event (the generation, already a mark), so it is noise by the
definition of the `playback-start-forecast` spec.

Principle: one owner for one fact: the page states why it stopped (it alone knows), the proxy states when it answered
(it alone knows). Not one side guessing the other's.

Rejected: placing every `STOPPED` stream at "now" (an error or reconnect freeze never releases: the forecast would
promise a start that does not come); treating `STOPPED` as `IDLE` (it would apply `forwardLimitSeconds` gating to a
stream that is not asking); the page stating the release time (the page's clock and the answer's arrival at the page
are later than the proxy's answer, and the page would own a fact the proxy owns).

## 3. Alternatives and their cost

| Question | Chosen | Rejected, with the reason |
|---|---|---|
| Processor share | read both numerator and denominator from `/proc/stat` | keep wall time and widen the rejection allowance: a chosen threshold, and a wrong divisor still biases every reading by the lag (the field counters read 1.067 where `/proc/stat` itself says 0.990: 8 % high) |
| Processor share | one sample | resetting only on a switch back to the same path: the first reading after a switch still has no baseline |
| Memory room | `grantableFor` states the budget's own rule | taking the whole free memory as the limit: ignores the policy's allowance; taking `max(allowed, held)`: still 0 between inputs |
| Seek release | page says why, proxy says when | see 2.4 |

Cost to build: four commits, each limited to the files named in 2.1 to 2.4, with their tests and docs. Cost to maintain: `grantableFor` restates a
consequence of `divideAllowance`; AC-30 compares it with the real division (it asks with a want equal to the grantable
and checks the share). Undo: each commit alone.

## 4. Docs

Commit 1 and 2: `docs/logs.md`, a new section "Host-load lines": no document describes the `host-load:` lines today
(`git grep -n -i "host.load" -- docs` finds one unrelated sentence, `encode-architecture.md:992`). It lists the machine
line (`HostLoad.#sayMachine`: `ffmpeg=`, `proxy=`, `system=`, `iowait=`, `over=`, `available=`) with the divisor of
2.1, the `ignored a reading` warning, and the three availability lines of 2.2. `docs/encode-architecture.md` is read
for any sentence that states the old divisor and changed with it. Commit 3: `docs/playback-start-forecast.md` (the memory
paragraph that says `memoryOf` states "the allowance", `:341-346`) and `docs/storage-architecture.md` (the division:
`grantableFor`). Commit 4: `docs/playback-start-forecast.md` (the `STOPPED` sentences, `:146-190`: a stream the page marks
`stoppedFor` is released at the proxy's seek answer), `docs/browser-proxy-contract.md` (`streams` entries: `stoppedFor`,
row of `net-report`, `:220`), `docs/logs.md` (`demand.streams` of the readiness line).

## 5. What the field shows

AC-35 reads: after the encode-rate line, 0 readiness lines with `delaySeconds: null`; 0 `host-load: availability unknown`
and 0 `ignored a reading` lines in the window; 0 `encoder-memory-release-unknown`; every seek-stopped stream's fact in
the readiness line has `stoppedFor`.
