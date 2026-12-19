# Design: Allocate the processor, the encode-input copy and encoder memory between the start forecast's jobs

Issue: torrent-tv/meta#257. Code read at proxy `origin/main` 47ce3b14; line
numbers are of that commit. Terms: a *chain* is the ordered work of one
forecast track (its runs' admission, copies, opening and pieces, then its
tail); a *stage* is one step of a chain; a *running set* is the multiset of
output keys of the encoder runs that are alive and not suspended, one entry per
run (`EncodeOrchestrator.runningCount`, `EncodeOrchestrator.js:570–580`, counts
the same runs).

## 1. Facts

### 1.1 Already on main (kept)

1. Intrinsic processor cost per output: `EncodeCost.loadOfOutput(address)` →
   `costSec`, seconds of the whole machine per second of film on a quiet host,
   or null where unpriced (`EncodeCost.js:543–549`, `#loadOfSession`
   `:578–608`). Learned readings are divided by the share left to encoders
   before filing (`:1005–1015`).
2. Machine capacity and contention: `ProcessorBudget.left()` (share of the
   machine encoders get, 1 where the host does not report its load,
   `ProcessorBudget.js:63–65`, `available-share.js:121–126`) and
   `penaltyFor(others)` (`ProcessorBudget.js:122–124`, `contention.js:49–82`;
   unmeasured is penalty 1 with `measured: false`, by that file's own rule
   `:55–62`). Wired as `parts.processor` (`wire-outputs.js:778`).
3. The precedent model of shared processing: costs of jobs running together
   add, the machine gives `left` seconds per second, and the penalty multiplies
   the sum: `speed = left / (penalty × (own + concurrent))`
   (`EncodeCost.#speedOnThisMachine` `:219–249` with `hwaccel.js:1356–1358`).
4. Memory admission of encoder inputs: `EncodeInputs` holds an allowance
   (`allow`, `EncodeInputs.js:160–165`) and the bytes held (`held()`, `:146`);
   `#hold` admits a request only when `allowed − held ≥ bytes` (`:669–683`); an
   input is released when its last bytes are written to the encoder
   (`AdmittedInput.js:153`, `:166–167`) or when its run ends
   (`EncodeRuns.js:1370`). An original input's least admission is one piece
   (`EncodeInputs.js` `#admitStretch` doc, `:685–689`); sources opened whole
   from disk hold no memory (`inMemory`, `:697`).
5. Run schedule per track (meta#256): admission → copy before the answer →
   opening beside the deferred copy → pieces (`startOfRun`,
   `playback-readiness.js:1699–1765`; tail `tailRunsCost` `:1784–1850`).
6. The shared link is already one machine for every stream
   (`services/viewer/link-schedule.js`): the precedent for a pure scheduler of
   a shared resource with release dates and precedence.

### 1.2 Missing, per AC

1. AC 1. Each track's production uses its own curve with no capacity shared
   between tracks (`playback-readiness.js:715–716`, tail `:1442`); each new
   run's copy uses the whole copy rate (`:1761–1762`; tail `:1840–1841`).
2. AC 2. No completion changes another track's rate (rates are constant per
   track, `rateCurveFrom` `:2429–2447`). A new run is admitted at
   `max(trackFinish, sourceArrival)` (`:1704`, `:1739`) whatever memory is
   held; a request refused for memory makes the forecast unavailable (`:1729`).
3. AC 3. Speed readings carry no record of the encoders they ran beside
   (`SpeedReadings.js:16–21`, `:39–44`); the forecast cannot tell an effective
   rate's scope. A soundtrack's cost is learned as `1 / quietSpeed − others`
   without removing the penalty (`EncodeCost.js:1079`), and the shared reading
   is filed as the soundtrack's alone speed (`:1052`) which
   `#loadOfSession` returns before the soundtrack's price (`:582–585`). The copy
   rate is the median of whole copies measured beside other copies
   (`EncodeInputs.js:849`).
4. AC 4. No forecast reason names a missing processor cost, capacity, copy
   resource identity or memory release.

## 2. Principle

A fluid (processor-sharing) schedule of resource-constrained chains,
dispatched by events: between two events the set of active stages is fixed
and each resource's capacity is divided between its active stages; at each
event (a stage completes, a release date passes, memory is released) the
division is computed again. Memory is a renewable resource used for admission
only, as in resource-constrained project scheduling: a stage that needs it
starts when the room holds it, and the room is restored by the release event
of the run that held it. A point or join adds no work; an unknown quantity is
named, never 0 (audit §6). One owner per fact: `EncodeCost` owns costs,
`ProcessorBudget` the capacity and penalty, `EncodeOrchestrator` the running
set, `EncodeInputs` the copy capacity, allowance and holds; `ViewerRequests`
reads them into plain values; the forecast owns the schedule.

Effective and intrinsic service are never combined:

1. Effective: the work rate of readings taken in running set S. Used for an
   interval only when the forecast's running set in that interval equals S
   for every active processing stage; no penalty, no availability and no
   capacity division is applied to it (it already contains them).
2. Intrinsic: costs `c_i` in quiet-alone units. In an interval with active
   processing chains A and background runs G (running now, not a forecast
   track), every active job and every background run progresses at
   `s = C / (p(|A| + |G| − 1) × (Σ_{i∈A} c_i + B))`, with `C` =
   `ProcessorBudget.left()`, `p` = `penaltyFor`, `B` = Σ costs of G. The
   machine's use `s × p × (Σc + B)` equals `C`, never more (AC 1). This is the
   precedent formula of §1.1.3 applied to the scheduled set.
3. Learning is the inverse of 2: a soundtrack reading `q` (already divided by
   `left`) taken with `n` running gives `c_own = 1 / (q × p(n − 1)) − others`.
   Re-applied in the same set, 2 then gives back `q × left`, the measured rate.

## 3. Data and owners

New fields of the forecast input, all plain values (`ViewerRequests` builds
them, §4.4):

```js
input.resources = {
  processor: {
    capacityShare: number,          // ProcessorBudget.left()
    capacityKnown: boolean,         // ProcessorBudget.availability()?.known === true
    penalties: [{ others: number, penalty: number, measured: boolean }],
                                    // ProcessorBudget.penaltyFor(k) for k = 0 .. |G| + tracks − 1
    background: {
      outputs: string[],            // running set entries whose output is not a forecast track
      costSecondsPerSecond: number | null   // Σ EncodeCost.loadOfOutput(o).costSec over them; null when any is null
    }
  },
  memory: {
    allowedBytes: number | null,    // EncodeInputs.memoryOf().allowedBytes
    heldBytes: number | null        // EncodeInputs.memoryOf().heldBytes (held(), shared bytes included)
  }
};
track.processor = { costSecondsPerSecond: number | null };   // EncodeCost.loadOfOutput(track.id)?.costSec ?? null
track.readings                     // unchanged shape: the summary of the readings of ONE scope (§4.4)
track.readingScope = { outputs: string[] } | null;           // that scope; null for no measured reading
track.runs[i].heldBytes = number | null;                     // live original-copy run: run.originalInput?.bytes ?? null
track.runs[i].heldInputs = [{ piece: number, bytes: number }] | null; // live packets run: each input it holds now (A3), the piece it writes and the piece ahead; null when unknown
track.input.copyResource = string;                           // EncodeInputs.admissionOf: COPY_SERVICE
track.input.prepared[i].heldBytes = number | null;           // the held result's bytes
track.input.pendingMemory[i].minimumBytes = number | null;   // #wanted.get(key)?.required
```

`track.input.copyBytesPerSecond` keeps its name and becomes the copy service's
capacity (§4.2.1). Memory held by anything other than the forecast tracks'
live runs and prepared stretches is `heldBytes − Σ track holds`; the schedule
never releases it (assumption A4).

## 4. Changes, in order

Each step is one commit that passes the pass/fail command of `tasks.md`.

### 4.1 `services/encode/quality/EncodeCost.js` — a soundtrack's own cost (AC 3)

In `learnFrom` (`:990–1091`):

1. Set `state.lastAloneSpeed = quietSpeed` (`:1052`) only when
   `othersCostSec === 0` (the reading was taken alone). The prediction-ratio
   log below it is unchanged.
2. For `kind === "audio"` with others running:
   `ownCostSec = 1 / (quietSpeed × penalty) − othersCostSec`, `penalty` =
   `contentionPenalty(this.#runningEncoders() − 1, this.#host().contentionPenalties).penalty`
   (the import exists, `:57`). Alone, penalty is 1 and nothing changes.

Hand case (test in `encode-cost.test.js`): penalties `{1: 1.25}`, left 1, a
picture priced 0.5 s/s (`lastAloneSpeed` 2), the soundtrack read at 1.28x with
2 encoders running → `loadOfOutput(soundtrack).costSec` = 1 / (1.28 × 1.25) −
0.5 = 0.125. On main it is 1 / 1.28 = 0.78125 (`lastAloneSpeed`); the filed
price is 0.28125.

### 4.2 `services/encode/EncodeInputs.js` (AC 1, AC 2, AC 3)

#### 4.2.1 Copy capacity over busy periods

Replace the per-copy sample at `:849` by a busy-period sample: keep a count of
copies in flight (a copy is in flight from its copy start to the settling of
`result.whole`) and, per busy period (from the count going 0 → 1 until it
returns to 0), the sum of `copiedBytes` of every copy that settled whole in it
and the period's length in ms. When the count returns to 0 and the period
holds at least one whole copy, `keep(this.#copyRates, bytes / periodMs)`. A
period in which a copy did not settle whole is not kept. Alone, the sample is
the copy's own rate as before. The `stretch copied` log line (`:854–856`) adds
`beside <k>` (the most copies in flight during it).

Hand case (test, fake clock): copy A of 4 MB from 0 to 2 s and copy B of 2 MB
from 1 s to 2 s → one sample 6 MB / 2000 ms = 3000 bytes/ms; on main the two
samples are 2000 and 2000.

#### 4.2.2 Read-only facts

1. `admissionOf(output)` (`:229–245`): `copyResource: COPY_SERVICE` with
   `export const COPY_SERVICE = "torrent-thread-reads"` (every copy reads
   through `readHeldRangesOf`, `torrent-pool-ports.js:18–21`, and one rate is
   measured for all of them); each `prepared` entry gains
   `heldBytes: result.bytes ?? null`; each `pendingMemory` entry gains
   `minimumBytes: this.#wanted.get(request.key)?.required ?? null`.
2. `memoryOf()` beside it: `{ allowedBytes: this.#allowed, heldBytes: this.held() }`.
   Creates, reserves and logs nothing.

### 4.3 Scope of a speed reading (AC 3)

1. `EncodeOrchestrator.runningOutputs()` beside `runningCount` (`:570`): the
   address of every run that is alive and not suspended, one entry per run.
2. `EncodeRuns`: when a run starts producing (where its clock starts) record
   `run.scopeAtLastReading = this.#host.runningOutputs()`; in `onSpeedMeasured`
   (`:1348–1351`) read the set again, and add to the reading
   `scopeOutputs: sameMultiset(previous, current) ? current : null`, then store
   `current` on the run. Wire `runningOutputs: () => parts.encodeOrchestrator.runningOutputs()`
   in `wire-outputs.js` beside `noteRunSpeedMeasured` (`:324`).
3. `SpeedReadings.note` (`:39–44`) keeps `scopeOutputs` (an array of strings or
   null) with the other capture fields.

### 4.4 `services/server/ViewerRequests.js` (all AC)

1. `trackRateReadings` (`:157–186`): of the measured readings, take the newest
   with an array `scopeOutputs`; summarize only the readings whose
   `scopeOutputs` equal it as a multiset; return `scope: { outputs }` beside
   `summary`. No such reading: `summary` from the projected seed as today and
   `scope: null`. Readings with `scopeOutputs` null are never summarized.
2. Track fields (`tracks.push`, `:1048–1096`): `readingScope: trackRate?.scope ?? null`,
   `processor: { costSecondsPerSecond: this.#host.encodeCost?.loadOfOutput(output.outputKey)?.costSec ?? null }`.
   A projected seed has `readingScope` null, so the forecast does not use it
   as an effective rate (§4.6.2).
3. `#runFactsOf` (`:1331–1357`): each live run gains
   `heldBytes: Number.isFinite(run.originalInput?.bytes) ? run.originalInput.bytes : null`.
4. `input.resources` (§3) beside `sources`: running set from
   `this.#host.runningOutputs()`; `background.outputs` are its entries not
   equal to any `tracks[i].id`; `background.costSecondsPerSecond` the sum of
   `encodeCost.loadOfOutput(o)?.costSec` over them, null when any is not
   finite and positive; `penalties` from `this.#host.processor.penaltyFor(k)`
   for k from 0 to `background.outputs.length + tracks.length − 1`; memory from
   `this.#host.encodeInputs.memoryOf()`.
5. `unavailableInput` (`:1229–1231`) also maps `forecast.unavailableResource`
   (`trackId`, `segmentIndex`, `phase: forecast.reason`).
6. `#sayHolding` (`:1372–1402`): §4.8.

### 4.5 `services/server/wire-outputs.js`

ViewerRequests host (`:585–655`) gains `runningOutputs`, `processor`
(`parts.processor`), `encodeCost` (getter), `encodeInputs` (getter). Nothing
else is composed here; `test/no-torrent/composition-root-states-no-facts.test.js`
stays green.

### 4.6 `services/viewer/resource-schedule.js` — new, pure (AC 1, AC 2, AC 4)

Style of `link-schedule.js`: a file doc stating the principle (§2), JSDoc
typedefs, no imports outside the viewer layer, no logging.

```js
/**
 * @param {object} params
 * @param {Array<{ id: string, output: string, stages: Generator<Stage, void, StageResult> }>} params.chains
 * @param {{ capacityShare, penalties, background: { outputs, costSecondsPerSecond } } | null} params.processor
 * @param {Map<string, { effective: number | null, scopeKey: string | null, cost: number | null }>} params.service
 *   per chain id: its effective work rate, the key of that rate's scope, its intrinsic cost
 * @param {{ roomBytes: number | null }} params.memory - allowed − held at the snapshot
 * @param {Map<string, number>} params.copyCapacity - bytes/s per copy resource key
 * @returns {{ unavailable: { reason: string, chainId?: string, term: string, outputs?: string[] } | null,
 *   summary: { intervals: number, effectiveIntervals: number, intrinsicIntervals: number, maxMachineShare: number | null } }}
 */
export function scheduleResources({ chains, processor, service, memory, copyCapacity })
```

Stages a chain yields (the generator receives `{ at, granted }` for the stage
it yielded last):

1. `{ kind: "until", at }` — a release date (source arrival, remaining opening
   of a live run).
2. `{ kind: "delay", seconds }` — a measured duration on no shared resource
   (the opening, effective by its own measurement, `run-open.js`).
3. `{ kind: "admit", choose: (roomBytes, at) => ({ bytes, value }) | null }` —
   memory admission: started, and again after every release, the scheduler
   calls `choose`; non-null is granted (`granted = value`, `bytes` reserved).
4. `{ kind: "release", bytes }` — instantaneous.
5. `{ kind: "work", resource: "processor" | "copy", key?, amount }` —
   film seconds on the processor, bytes on copy resource `key`.
6. `{ kind: "all", stages: Stage[] }` — branches of `until`, `delay` and
   `work`; completes when all have.
7. `{ kind: "after", chain }` — completes when chain `chain` has finished.

Loop: at time `t` take active stages; compute rates; the next event is the
earliest of each active work stage's `t + remaining / rate`, each `until`, each
`delay` end; advance every active work stage by `rate × Δ`; complete stages;
resume their generators at the event time; retry waiting admissions in
(request time, chain order). Rates:

1. Processor, chains A active, `key` = the sorted join (by `"\n"`) of
   `background.outputs` and the `output` of each chain in A. If every chain in
   A has `scopeKey === key` and a finite `effective`: rate = `effective`
   (effective interval). Else intrinsic per §2.2 (intrinsic interval); record
   `machineShare = s × p × (Σc + B)` and keep its maximum. Missing `processor`
   → `processor-allocation-unavailable` (term `capacity`); a chain's cost not
   finite and positive → `processor-cost-unavailable` (term `intrinsic-cost`,
   `chainId`); background cost null with background non-empty → same reason,
   term `background-cost`, `outputs`. Penalty for `k` others is the entry of
   `penalties` with `others === k`.
2. Copy, stages on resource `key`: each gets `copyCapacity.get(key) / n`
   (`n` active copy stages on that key). Two copy stages active with a missing
   `key` → `copy-resource-unavailable` (term `resource-identity`, `chainId`);
   no capacity for a key → `copy-service-unavailable` (existing reason).
3. Rate 0: the stage and the rest of its chain complete at `Infinity`, as a
   zero rate does today (`rateCurveFrom`, `finish`).
4. A waiting admission when no event remains → `encoder-memory-release-unknown`
   (term `release`, `chainId`). `roomBytes` null with an admission requested →
   `encoder-memory-unavailable` (term `capacity`).

### 4.7 `services/viewer/playback-readiness.js` (AC 1, AC 2, AC 4)

1. Require `input.resources`; absent → `result(..., "resource-facts-unavailable")`
   with `unavailableResource: { term: "resources" }`. Remove the curve checks
   that end in `encode-rate-unavailable` (`:546`, `:566–571`, `:1432`); a track
   with neither an effective rate in scope nor a cost is caught by §4.6.1.
   Search every repository beside meta for `encode-rate-unavailable` and change
   each use in the same task (meta `AGENTS.md` Process rule 3).
2. Per track build `service.get(trackId)` = `{ effective: rateCurve(track.readings, now, "piece")?.rateAt(0) ?? null,
   scopeKey: track.readingScope ? sorted join of track.readingScope.outputs : null,
   cost: track.processor?.costSecondsPerSecond ?? null }`.
3. Source arrivals (`:628–694`) are computed as today, before the schedule.
4. Replace the production loop (`:695–725`) and the time arithmetic of
   `startOfRun` by one generator per track, `function* chainOf(trackIndex, ...)`,
   which walks that track's jobs in media order and yields, per piece:
   1. produced or no work: nothing; production at 0 as today.
   2. inside a live run (first piece of it): `all([until(openingRemainingSeconds),
      after(liveCopy)])`, where `liveCopy` is an extra chain started at 0 with
      one copy stage of `copyRemainingSeconds × copyBytesPerSecond` bytes; the
      run's `heldBytes` is released after its last piece in the window
      (span end), or at the chain's end.
   3. inside a prepared stretch: `until(sourceArrivalAt)`, then
      `all([delay(openSeconds), after(preparedCopy)])` (`preparedCopy` as
      `liveCopy`); its `heldBytes` released after its last piece.
   4. a new run (also a piece inside `pendingMemory`, using its
      `minimumBytes`; without it the reason stays
      `encoder-memory-admission-pending`): `until(max(free, sourceArrivalAt))`,
      then `admit(choose)`. `choose(room, at)` forms the stretch as
      `startOfRun` does (`:1735–1754`) with admission time `at`, stopping
      before the first piece whose addition makes the stretch's memory exceed
      `room`; memory of a stretch = `split.headerBytes + split.deferredBytes`
      (`original-copy`), 0 (`original-file`), the piece's `copyBytes`
      (`packets`, per piece, fact A3). The first piece alone over `room`
      → null (wait). Then `work(copy, headerBytes)`, then
      `all([delay(openSeconds), work(copy, deferredBytes)])`.
   5. each piece: `until(sourceArrivalAt)`, `work(processor, encodeWork)`;
      `packets` admits a piece's input before it and releases it after it, and
      admits the next piece's input when the piece starts, if the run reaches
      that piece (A3: the input ahead is prepared while a piece is written), so
      a packets run holds at most two pieces' inputs; a live packets run's
      `heldInputs` are admitted at the start and each is released when its
      piece is made. An input ahead that does not fit when its piece before
      starts is taken when its own piece is due; if it does not fit then
      either, the run ends there (`nextPacketInputs.next` returns null) and that
      piece is the first piece of a new run (item 4, with its opening). After
      the last piece of a stretch, `release(stretch memory)`.
   6. after the near window, the tail: the runs of `tailRunsCost` (`:1784–1850`)
      as `work(copy, header)` then `all([delay(open), work(copy, deferred)])`
      each, without memory (recorded limit L2), then
      `work(processor, tail work)` from `tailWorkOf`'s work arithmetic
      (`:1418–1430`).
   The generator records, per piece, `productionStartAt` (its processor stage
   start), `at` (its completion), the run terms of `productions` (`:717–720`:
   `runAdmissionAt` = admission grant, `runHeaderCopySeconds` and
   `runStretchCopySeconds` = those stages' scheduled durations,
   `runOpenSeconds`) and `processorModel` (`effective`, `intrinsic` or `both`
   over the stage) and `processorSpeed` = `encodeWork / (at − productionStartAt)`;
   per tail its `productionStart` and `finishedAt`.
5. `tailWorkOf` (`:1413–1455`) takes `productionStart` and `finishedAt` from
   the schedule instead of `processing.finish` (`:1442`); its other outputs are
   unchanged. `trackFinish` is the track's last near-window completion from the
   schedule.
6. Result: `resourceAllocation: summary` plus `capacityShare`,
   `capacityKnown`, `penaltyMeasured` (all entries used were `measured`);
   `unavailableResource` beside `unavailableRun` on a stop; `holdingRun` gains
   `processorModel`, `processorSpeed`, `memoryWaitSeconds` (admission grant −
   admission request) and `runningOutputs` (count of the interval's key at the
   holding piece's completion).
7. The comment at `:607–620` and the file doc (`:1–20`) say what is shared and
   how (§2); "which this does not model (audit 7.4)" is removed.

### 4.8 Log line (field check)

`#sayHolding` appends, for a held production with `holdingRun`:
`; processor <model> <speed>x with <n> running` and, when
`memoryWaitSeconds > 0`, `; memory admission waited <s>s`. The
`playback readiness` line carries `resourceAllocation` and
`unavailableResource` with the rest of the forecast (`:1261`). On the
Home Assistant host the field check is: the held line's processor speed of a
piece against the speed the run then measured for it (`encode-run` and
`prediction` lines of the same output), with picture and soundtrack running
together, and again after one of them ends.

### 4.9 Docs and changeset

`docs/playback-start-forecast.md`, section "Current forecast": the shared
resources, the two service modes and their scopes, memory as admission, the
new reasons. A `patch` changeset in `.changeset/`.

## 5. Assumptions and the measurement that settles each

1. A1 Equal film speed under intrinsic sharing (§2.2) is the existing
   budget's assumption (`hwaccel.js:1356–1358`), not a measurement. Settled by
   the per-process core shares `storage/processor-report.js` records per second
   for two encoders running together, compared with the costs times their
   speeds.
2. A2 A run's memory is released when its last piece is made. The input is
   released when its last bytes are written (`AdmittedInput.js:153`); the gap
   to the last piece is the encoder's buffer. Settled by the `encode input
   storage of run` line (`EncodeRuns.js:1371`) against the last piece's
   `published` line of the same run.
3. A3 Fact, read by the implementer on 2026-12-19: an input is one piece and
   is released once its bytes are written (`AdmittedInput.writeAdmittedInput`),
   but `nextPacketInputs` (`services/encode/next-packet-input.js`, `begin`)
   takes the next piece's input as soon as a piece is taken. A packets run
   therefore holds the input of the piece it writes and of the piece after it,
   and §4.7.5 schedules both.
4. A4 Memory held outside the forecast's tracks, and background runs, continue
   through the horizon. The forecast cannot see their end; an admission that
   only their release could give is `encoder-memory-release-unknown`, not a
   guessed time.
5. A5 Copies on the one copy service share it equally while they overlap.
   Settled by the `beside <k>` copy lines (§4.2.1): two overlapping copies'
   durations against bytes over the busy-period capacity.

## 6. Recorded limits

1. L1 A run that is opening or waiting for input is in a reading's running
   set but holds no processor in the schedule (opening is a measured
   `delay`). A set that changes and changes back within one piece is not seen
   (§4.3 compares the set at two readings).
2. L2 Tail runs are admitted without a memory wait: the tail's processing is
   one aggregate stage, so a tail run's release time is not known.
3. L3 One copy service for the proxy; a per-device split waits for copies
   measured on two devices.

## 7. Not changed

The download service and source arrivals, the link schedule, the browser's
processing, the continuity constraints and the result's other fields.
