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
set, `EncodeInputs` the copy capacity, allowance and holds, and what an
admission is charged and a release frees (its ledger rule, §4.2.3); `ViewerRequests`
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
      outputs: string[],            // the running set less one entry per forecast track, as a multiset (§4.4.4)
      costSecondsPerSecond: number | null   // Σ EncodeCost.loadOfOutput(o).costSec over them; null when any is null
    }
  },
  memory: EncodeInputs.memoryOf() | null   // §4.2.3: { ledger, admit, release }; null when not stated
};
track.processor = { costSecondsPerSecond: number | null };   // EncodeCost.loadOfOutput(track.id)?.costSec ?? null
track.readings                     // unchanged shape: the summary of the readings of ONE scope (§4.4)
track.readingScope = { outputs: string[] } | null;           // that scope; null for no measured reading
track.runs[i].hold = string | null;                          // live original input: run.originalInput?.hold ?? null (§4.2.3)
track.runs[i].heldInputs = [{ piece: number, hold: string }] | null; // live packets run: each input it holds now (A3), the piece it writes and the piece ahead; null when unknown
track.input.copyResource = string;                           // EncodeInputs.admissionOf: COPY_SERVICE
track.input.claimOf = (stretch, sourceBytes) => MemoryClaim | { unavailable: string }; // §4.2.3, read-only
track.input.prepared[i].hold = string | null;                // the held result's hold
track.input.pendingMemory[i].minimumBytes = number | null;   // #wanted.get(key)?.required
```

`track.input.copyBytesPerSecond` keeps its name and becomes the copy service's
capacity (§4.2.1). EncodeInputs is the one owner of encoder-input memory: what
an admission is charged, what each hold frees when it ends, and the room an
admission is measured against are answered by its ledger rule (§4.2.3); the
forecast forms stretches and names holds, and computes no byte of memory
itself. Memory held by anything other than the forecast tracks' named holds
stays in the ledger; the schedule never releases it (assumption A4).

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
   `hold: result.hold ?? null` (§4.2.3); each `pendingMemory` entry gains
   `minimumBytes: this.#wanted.get(request.key)?.required ?? null`; and
   `claimOf` (§4.2.3).
2. `memoryOf()` beside it: the ledger and its rule (§4.2.3). Creates,
   reserves and logs nothing.

#### 4.2.3 The memory ledger: one owner of encoder-input memory (amendment after review round 1)

Review round 1 of torrent-tv/proxy#115 (finding 1) found that the forecast
computed a stretch's memory itself and released a run's whole input. Facts at
PR head de76421b (line numbers of that commit):

1. `held()` is `#held + #shared.bytes` (`EncodeInputs.js:163`): whole
   reservations plus every charged part of the shared store, used or not.
2. A packets input and an original input of a source without common ranges
   reserve their whole bytes through `#hold` (`:688–697`, `:855–863`;
   `admitInput` bytes count every range and, for a track that
   `pcmNormalization` converts, its packets' ranges again,
   `AdmittedInput.js:12–14`). `#hold` first trims unused shared parts,
   `#shared.trim(allowed − #held − bytes)` (`:703`), then admits when
   `allowed − held() ≥ bytes` (`:704`). The trim keeps the parts in insertion
   order and discards those with no refs and not loading until the charged
   bytes are under the limit (`OriginalInputStore.js:40–48`).
3. An original input whose sources all state common ranges is shared
   (`:728`, `:846–854`): `acquire` charges only the ranges no part already
   holds (`bytesNeeded`, `#missing`, `OriginalInputStore.js:97–119`), against
   `roomNow() = min(capacity, allowed − held())` (`:816`, `:848`), with no
   trim. Sources opened whole from disk are not passed to it (`inMemory`,
   `:729`, `:848`). New parts are cut at the common ranges' boundaries and
   marked `common` (`OriginalInputStore.js:126–141`); every part overlapping
   the input's ranges is pinned by the lease (`:144–153`). The output becomes
   an owner of the files it reads (`retain`, `EncodeInputs.js:591`) until it
   is forgotten (`:492`, `EncodeRuns.js:772`).
4. A lease's release unpins its parts; a part left with no pin is discarded
   unless it is common, holds its bytes and its file still has an owner
   (`#discardUnused`, `OriginalInputStore.js:65–69`). So a run's release frees
   its own ranges that no other lease pins, never the common ranges of a file
   that is still owned, while `heldBytes = result.bytes` (`OriginalInput.js:17`,
   `:153`) counted all of them.
5. A copy reads only the parts the lease created (`fresh`,
   `OriginalInputStore.js:159`); a range already held is not read again
   (`sharedBytes`, `:149`).

Design. EncodeInputs states its memory as a plain ledger and answers, by a
pure rule over that ledger, what an admission is charged and what a release
frees. The forecast passes the ledger through the schedule and never adds or
subtracts bytes itself.

```js
// EncodeInputs.memoryOf() — read-only; reserves, logs and changes nothing
{
  ledger: {
    allowedBytes: number,                 // #allowed
    capacityBytes: number | null,         // #capacity(): the sharing path's room is min(capacity, allowed − held) (:816)
    wholes: [{ hold: string, bytes: number }],   // every reservation made by #hold, by hold id
    parts: [{ file: string,               // "<sourceKey>:<fileIndex>", the key of copySplitAt's sourceId
              first: number, last: number, // inclusive bytes
              common: boolean, loading: boolean,
              pins: string[] }],          // hold ids pinning it; "transient" for a protect() or an HTTP answer's pin
                                          // (store insertion order, the order trim walks)
    ownedFiles: string[]                  // files with at least one owner (retain)
  },
  admit: (ledger, hold, claim) => { ledger, chargedBytes: number, copy: { headerBytes: number, deferredBytes: number } } | { ledger, refused: true },
  release: (ledger, hold) => { ledger, freedBytes: number }
}

// MemoryClaim — what EncodeInputs.admissionOf(output).claimOf(stretch, sourceBytes) answers
{ kind: "whole", bytes: number }                                   // packets: sourceBytes, the piece's source bytes
| { kind: "shared", files: [{ file: string, ranges: [[number, number]], commonRanges: [[number, number]] }] }
                                                                   // original input: per copied source, unionInclusive(common ∪ [first, last])
| { unavailable: "common-ranges" | "pcm-normalization" | "input-path" }
```

1. `services/encode/memory-ledger.js` (new, pure, no imports outside the
   encode component): `admitClaim(ledger, hold, claim)` and
   `releaseHold(ledger, hold)`. Every answer is a new ledger; the argument is
   never changed.
   1. `whole` (fact 2): walk `parts` in order, discarding each with no pin and
      not loading, until Σ part bytes ≤ `allowedBytes − Σ wholes − bytes`;
      admitted when `allowedBytes − (Σ wholes + Σ part bytes) ≥ bytes`, the
      claim then added to `wholes`; `chargedBytes = bytes`, `copy` both 0.
      Refused: `{ ledger, refused: true }`, whose ledger keeps the trim, as
      `#hold` trims before it refuses (`EncodeInputs.js:703–704`); the
      scheduler keeps that ledger. A `shared` refusal returns the ledger
      unchanged, also as `{ ledger, refused: true }`.
   2. `shared` (fact 3): `chargedBytes` = the bytes of the claim's ranges no
      part of its file covers; admitted when `chargedBytes ≤
      min(capacityBytes ?? Infinity, allowedBytes − held)`, with no trim. On
      admission the missing ranges become parts cut at the claim's common
      ranges, every part overlapping the claim's ranges gains the pin `hold`,
      and the claim's files join `ownedFiles`. `copySplitOf`
      (`OriginalInput.js:257–262`) applied to each file's claim ranges (not to
      the missing ranges alone) decides which bytes are read before the answer:
      `copy.deferredBytes` is the missing bytes inside the largest claim range
      when the file's claim has two or more ranges, `copy.headerBytes` every
      other missing byte; a file's claim of one range defers nothing, as
      `copySplitOf` gives (fact 5).
   3. `releaseHold`: removes `hold` from `wholes` (its bytes freed) and from
      every part's pins; a part left with no pin and not loading is discarded,
      its bytes freed, unless it is common and its file is in `ownedFiles`
      (fact 4). A hold the ledger does not name frees 0.
   4. The store's own `#missing` (`OriginalInputStore.js:97–112`), trim order
      (`:40–48`) and kept-when-unused condition (`:65–69`) are moved into this
      file as functions over plain parts and called by `OriginalInputStore`, so
      the store and the ledger are one code.
2. Hold ids. `OriginalInputStore.acquire` gives each lease `id`
   (`lease:<n>`, a counter of the store) and records each part's pins by
   lease id beside `refs`; `protect` and a pinned `slices` answer pin as
   `transient`. `#hold` names each reservation `hold:<n>` and keeps
   `#wholes: Map<id, bytes>`; `#held` becomes Σ of it, one fact. The release
   function it returns carries `hold`. `admitOriginalInput` results gain
   `hold` (the lease id with storage, else the release's `hold`); `admitInput`
   results gain `hold`. `EncodeRuns.heldInputs` (`EncodeRuns.js:1452`) states
   `{ piece, hold: input.hold }`.
3. `admissionOf(output).claimOf(stretch, sourceBytes)` reads the output's
   last resolved input (`#terms`, which gains `diskSources`, the sources opened
   from disk, and `pcmNormalized`, whether a packets input converted a track,
   `pcmNormalization`):
   1. `packets`: `{ kind: "whole", bytes: sourceBytes }`; with
      `pcmNormalized`, `{ unavailable: "pcm-normalization" }` (the converted
      packets' bytes are not known before the input is resolved; assumption A6
      for the rest).
   2. `original-copy` or `original-file`: `shared`, one entry per source of
      `stretch` not in `diskSources`
      (`ranges = unionInclusive([...common, [first, last]])`,
      `commonRanges = common`); every source on disk gives `files: []`,
      charged 0.
   3. A source of `stretch` not on disk whose common ranges are unknown
      (`commonRanges === null`, `:976–981`): `{ unavailable: "common-ranges" }`
      (the forecast stops earlier on the copy split, `NO_COPY_SPLIT`, for the
      same input). No resolved input yet: `{ unavailable: "input-path" }` (the
      forecast stops earlier with `encoder-input-path-unknown`).
4. What a hold frees is always asked of `release` at the moment the schedule
   ends it, with the holds alive then: two leases pinning the same ranges (the
   picture and the soundtrack of one Matroska file read the same bytes,
   `OriginalInput.js:58–60`) free them once, when the second ends.
5. Unknown terms: `resources.memory` null (no `memoryOf`) → an admission is
   `encoder-memory-unavailable` (term `capacity`); a claim answered
   `unavailable` → `encoder-memory-charge-unavailable` (term: the claim's
   word, `trackId`); a live run or prepared stretch with `hold` null, or a
   live packets run with `heldInputs` null, stays held in the ledger and is
   never released by the schedule, so an admission only its release could
   give is `encoder-memory-release-unknown` (term `release`).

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
   Scope chooses only what is summarized: `captures` are those of every
   measured reading, whatever its scope, so the encoder capture keeps its
   measured validity and the track its `processedSeconds` and
   `processingRanges` (`:1084–1113`) when every reading's scope is null (review
   round 1, finding 6: at de76421b the fallback returned the projection's
   capture, validity `unknown`, and the live run's finished work was charged
   again). With no scoped reading and no seed, `summary` is null and the
   captures are still the measured readings'.
2. Track fields (`tracks.push`, `:1048–1096`): `readingScope: trackRate?.scope ?? null`,
   `processor: { costSecondsPerSecond: this.#host.encodeCost?.loadOfOutput(output.outputKey)?.costSec ?? null }`.
   A projected seed has `readingScope` null, so the forecast does not use it
   as an effective rate (§4.6.2).
3. `#runFactsOf` (`:1331–1357`): each live run gains
   `hold: run.originalInput?.hold ?? null` and `heldInputs` from
   `run.heldInputs()` as `{ piece, hold }` (§4.2.3); each prepared entry its
   `hold`; `claimOf` passes through with the rest of `admissionOf`.
4. `input.resources` (§3) beside `sources`: running set from
   `this.#host.runningOutputs()`; `background.outputs` are its entries less
   one entry per track, as a multiset: with two runs of a track's output
   alive, one of them is background (review round 1, finding 2: at de76421b
   `ViewerRequests.js:1388` removed every entry of a track's output);
   `background.costSecondsPerSecond` the sum of
   `encodeCost.loadOfOutput(o)?.costSec` over them, null when any is not
   finite and positive; `penalties` from `this.#host.processor.penaltyFor(k)`
   for k from 0 to `background.outputs.length + tracks.length − 1`; memory
   `this.#host.encodeInputs?.memoryOf?.() ?? null`, the ledger and its rule
   (§4.2.3), passed on unchanged.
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
 * @param {{ ledger: object, admit: Function, release: Function } | null} params.memory
 *   the memory owner's ledger at the snapshot and its rule (§4.2.3); the scheduler keeps the
 *   current ledger and never reads inside it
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
3. `{ kind: "admit", releasing?: string[], choose: (fits, at) => ({ hold?, claim?, value }) | null }` —
   memory admission. The holds in `releasing` are released first, in the same
   instant, with no other admission between (the packets exchange of
   §4.7.4.5). Then, and again after every release, the scheduler calls
   `choose` with `fits(hold, claim)`: the `chargedBytes` (and `copy`) that
   `memory.admit` answers on the current ledger, or null, committing nothing
   except one thing: a `whole` claim it refuses keeps its trim, so the
   scheduler keeps the trimmed ledger of a `{ ledger, refused: true }` answer,
   as `#hold` trims before it refuses (`EncodeInputs.js:703–704`).
   A non-null answer is granted (`granted = value`); when it names a `claim`,
   the scheduler commits `memory.admit(ledger, hold, claim)` and keeps the new
   ledger. An answer without a claim takes no memory.
4. `{ kind: "release", hold }` — instantaneous: the scheduler keeps the
   ledger `memory.release(ledger, hold)` answers and retries the waiting
   admissions. With `memory` null it changes nothing: an unknown ledger stays
   unknown (review round 1, finding 3: at de76421b `room += bytes` on a null
   room turned it into a number, `resource-schedule.js:120`).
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
   (term `release`, `chainId`). `memory` null with an admission requested,
   before or after any release → `encoder-memory-unavailable` (term
   `capacity`).
5. `SAME_TIME` (`resource-schedule.js:63`, relative tolerance 1e-12 for a work
   stage completing at an event computed from another) is a chosen number with
   no measurement behind it (review round 1, finding 7): it stays a named
   constant, its doc marks it as chosen and says what it absorbs (the rounding
   of `remaining − rate × Δ` over successive events), per meta `AGENTS.md`
   "Engineering judgement".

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
      run's `hold` is released (`release(hold)`) after its last piece in the
      window (span end), or at the chain's end.
   3. inside a prepared stretch: `until(sourceArrivalAt)`, then
      `all([delay(openSeconds), after(preparedCopy)])` (`preparedCopy` as
      `liveCopy`); an original stretch's `hold` released after its last piece.
      A prepared `packets` input (`to: null`) is the input of its piece
      `from` alone: its `hold` is that piece's input hold and is released when
      that piece is made, as every packets input (item 5), never at the
      chain's end (review round 1, finding 5: at de76421b it came back only at
      the chain's end, tail included; `docs/playback-start-forecast.md`,
      "Shared resources": "Each input comes back when its piece is made").
   4. a new run (also a piece inside `pendingMemory`, using its
      `minimumBytes`; without it the reason stays
      `encoder-memory-admission-pending`): `until(max(free, sourceArrivalAt))`,
      then `admit(choose)`. `choose(fits, at)` forms the stretch as
      `startOfRun` does (`:1735–1754`) with admission time `at`, stopping
      before the first piece whose addition makes `fits(hold, claim)` null,
      where `claim = input.claimOf(stretch ranges, copyBytes)` of the pieces
      so far (`rangesOf`, merged per source as `splitOfRun` does) and `hold`
      a new id `<chain id>#<n>`; a `packets` run claims its first piece's
      input only (`claimOf` of that piece, fact A3). The first piece alone not
      fitting → null (wait). A claim answered `unavailable` →
      `encoder-memory-charge-unavailable` with its term. An `original-file`
      input is admitted the same way (its claim names no file and is charged
      0). The forecast neither adds nor subtracts bytes: the copy before the
      answer and the deferred copy are the granted answer's `copy.headerBytes`
      and `copy.deferredBytes` (only the ranges not held yet are read,
      §4.2.3 fact 5): `work(copy, headerBytes)` when above 0, then
      `all([delay(openSeconds), work(copy, deferredBytes)])`. A piece inside
      `pendingMemory` begins a run the same way; its `minimumBytes` null keeps
      the reason `encoder-memory-admission-pending`.
   5. each piece: `until(sourceArrivalAt)`, `work(processor, encodeWork)`;
      `packets` admits a piece's input (`claimOf` of that piece, a hold of
      its own) before it and releases that hold after it, and
      admits the next piece's input when the piece starts, if the run reaches
      that piece (A3: the input ahead is prepared while a piece is written), so
      a packets run holds at most two pieces' inputs; a live packets run's
      `heldInputs` are admitted at the start and each is released when its
      piece is made. An input ahead that does not fit when its piece before
      starts is taken when its own piece is due; if it does not fit then
      either, the run ends there (`nextPacketInputs.next` returns null) and that
      piece is the first piece of a new run (item 4, with its opening). The
      input ahead taken as a piece starts is one admission with
      `releasing: [the hold of the piece made just before]`. After the last
      piece of a stretch, `release(stretch hold)`.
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

After review round 1, the paragraph "Memory is admission only." of "Shared
resources" (at de76421b, `docs/playback-start-forecast.md:284–300`) is
rewritten from §4.2.3: EncodeInputs states the memory as a ledger and answers
what an admission is charged (only ranges no part holds yet, none for a file
read from disk; a packets input its piece's bytes, after the unused shared
parts are trimmed) and what a hold frees when it ends (common ranges stay
while their file has an owner; ranges another run pins stay until it ends);
the forecast passes the ledger through its schedule and adds no byte itself.
The sentence "a request refused for memory that states the least it could run
on is scheduled the same way" stays; "Each input comes back when its piece is
made" then also holds for a prepared packets input (§4.7.4.3). The reason
`encoder-memory-charge-unavailable` is listed with the others.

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
   guessed time. The same holds for the owners of a file (§4.2.3): a forecast
   track's output is forgotten only once it is gone (`forgetEncodingOfGone`,
   `EncodeRuns.js:771–772`), which it is not while its viewer waits, so the
   ledger's `ownedFiles` change in the schedule only by admissions.
5. A5 Copies on the one copy service share it equally while they overlap.
   Settled by the `beside <k>` copy lines (§4.2.1): two overlapping copies'
   durations against bytes over the busy-period capacity.
6. A6 A packets input holds the piece's source bytes as the forecast states
   them (`sourceBytesOf`, the piece's mapped source ranges), and `claimOf`
   charges that (§4.2.3 item 3.1); the real input holds its resolved ranges
   (`AdmittedInput.js:12–14`). Settled by the `encode input #<n>..#<n> of
   <output>: ready …, <bytes> bytes` line of a packets input
   (`EncodeInputs.js:619`) against the source bytes of piece `<n>` in the
   output's segment input table.

## 6. Recorded limits

1. L1 A run that is opening or waiting for input is in a reading's running
   set but holds no processor in the schedule (opening is a measured
   `delay`). A set that changes and changes back within one piece is not seen
   (§4.3 compares the set at two readings).
2. L2 Tail runs are admitted without a memory wait: the tail's processing is
   one aggregate stage, so a tail run's release time is not known.
3. L3 One copy service for the proxy; a per-device split waits for copies
   measured on two devices.
4. L5 A part pinned `transient` (an admission's `protect`, an HTTP answer's
   pin, `OriginalInputStore.js:81–90`, `:207`) is never unpinned in the
   schedule: those pins have no hold to release. The ledger then frees fewer
   bytes than the store, so an admission waits longer, never less.

## 7. Not changed

The download service and source arrivals, the link schedule, the browser's
processing, the continuity constraints and the result's other fields.
