# Design: Allocate the processor, the encode-input copy and encoder memory between the start forecast's jobs

Issue: torrent-tv/meta#257. Code read at proxy `origin/main` 47ce3b14; line
numbers are of that commit, except in the parts marked "round 3", whose
line numbers are of proxy main fa8e6a4d (v2.108.23). Terms: a *chain* is the
ordered work of one forecast track (its runs' admission, copies, opening and
pieces, then its tail), or, from round 3, of one live run of that track
(§4.7.8); a *stage* is one step of a chain; a *running set* is the multiset of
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

### 1.3 Field check of 2026-12-19 (round 3)

Proxy 2.108.23 (main de3d235f) on the Home Assistant host, film "The Cat
Returns": picture copied (`v=0/copy`), soundtrack AC-3 encoded to AAC. Logs:
`/Users/silentimp/Work/torrent-tv/logs/session-logs-2026-12-19-ttv257-field/`
(`proxy-window.log`, `client-2.log`, `page-driver.log`); code lines are of
fa8e6a4d.

1. Three `playback held` lines (`proxy-window.log` lines 10427, 21843, 27904;
   20:41:59.440, 20:46:38.337, 20:49:04.977) give delays of 1707.40 s,
   533.27 s and 2602.02 s, all "by the production of …audio-only… #14 / #223 /
   #242", with `aheadSeconds` 4505.196, 3005.28 and 2873.45: the media from the
   position to the film's end (`durationSeconds` 4505.28; positions 0, 1500,
   1631.83). None has a `; run` or `; processor` clause.
2. These are the tail's production constraint, `constrain(finishedAt −
   max(0, ahead − reserve), "production", trackIndex, segmentIndex, …)`
   (`playback-readiness.js:1668`): 6208.60 − (4505.20 − 4) = 1707.40 with
   `reserveSeconds` 4. Its `segmentIndex` is the near window's last piece,
   `state.segments.at(-1).index` (`:1570`), not a piece of the tail. The tail's
   source and delivery constraints are labelled the same way (`:1661`,
   `:1699`). `holdingProduction` looks that index up among the window's jobs
   (`:1088`); window piece #14 was made, so its terms are `NO_RUN_TERMS`
   (`:2037`, state null) and `holdingRun` is absent (`:1111`). The tail's
   processing stage keeps only its start and finish
   (`tails.set(trackIndex, { productionStart, finishedAt })`, `:2139`).
3. The same labelling is older than this change: at v2.108.20
   (`logs/meta-259-field-20261219T173756Z-v2.108.20/proxy-window.log`,
   17:38:09–17:39:25) tail holds read "#14 … against 4505.20s ; run new", the
   run clause of window piece #14, not of the tail.
4. The background of a forecast is the running set less one entry per track
   (`ViewerRequests.js:1396–1416`), kept for the whole schedule (assumption A4
   at fa8e6a4d). The picture's copy is made by runs of one to a few pieces
   that overlap at each handoff: `encode-plan` lines 20:41:58.759 `move #201..
   keep #192..#200`, 20:46:37.285 `start #454.. keep #452..#453`,
   20:49:03.251 `move #602.. keep #600..#600, keep #601..#601 … live=3`.
   Neither the running set, the background, nor the reading scopes are in
   the log.
5. Probe of `scheduleResources` at fa8e6a4d on plain values (planner,
   2026-12-19; no test, no torrent): capacity share 0.2919, 0.5213, 0.3266
   (`capacityShare` of the three readiness lines); penalty 2.03 beside one
   job and 3.88 beside two (`hwaccel:` line 20:35:11.347); each track's cost
   from its `encode-plan` `speed` divided by the `for-encoders` share of the
   `host-load` line before it (soundtrack 1 / 9.7, 1 / 10.6, 1 / 4.81; picture
   1 / 59, 1 / 11.2, 1 / 243; the soundtrack's 4.81x is also the `latest 4.81x`
   of `transcode:` 20:48:54.765); tail work from `tailWorkFraction`
   (`playback-readiness.js:417–424`, e.g. soundtrack 4383 × 0.857 = 3755 s).
   Soundtrack tail finish:

   | held line | forecast | background none | [video] | [video, video] |
   |---|---|---|---|---|
   | 20:41:59 | 6208.6 | 2818 | 6183 | — |
   | 20:46:38 | 3534.5 | 1145 | 3566 | 6422 |
   | 20:49:04 | 5471.5 | 1510 | 3108 | 5793 |

   The column that matches is the count of extra picture runs in the
   `encode-plan` lines of fact 4 (1, 1, 2). With no background, no tail
   finishes after the film's media ahead less the reserve: none holds.
   The costs are derived, not logged (`lastAloneSpeed` is not in the log), so
   this is analysis; the readiness-line fields of §4.8 make it a reading.
6. At v2.108.21 the tail used the track's own measured curve
   (`processing.finish(work, …)`, tail of `tailWorkOf`); its field log
   (`logs/meta-259-field-20261219T184658Z-v2.108.21/proxy-window.log`,
   18:47:06–18:48:14) has nine holds of 0.02–6.54 s, all window pieces. The
   tail holds of fact 1 came with this change.
7. The viewer did not see these delays: line 10427 is consumer `dfb4f961`
   before the page's start at 20:44:03 (`page-driver.log`); the forecast after
   each held line answered `trajectory-safe-now`; the seek wait was 15.6 s,
   `seeking` 20:46:35.172 to `playing` 20:46:50.823 (`client-2.log`).
8. Effective intervals: 619 of 622 at 20:41:28.570, 580 of 582 at
   20:45:05.363, 541 of 543 at 20:46:04.756; 0 or 1 in every held forecast.
   `resourceAllocation` counts intervals, not seconds; most of the 704
   intervals at 20:41:59.435 are the copy and opening stages of tail runs.
9. The two forecasts that released the start (20:44:06.196) and the seek
   (20:46:50.776) had `capacityShare` 1 with `capacityKnown` false: the
   `host-load` reading before each was ignored ("not a share of the machine",
   22 such lines from 20:35:11 to 20:50:03, `HostLoad.js:750`), and
   `leftForEncoders` answers 1 for an unknown availability
   (`available-share.js:121–125`, `ProcessorBudget.left()` `:63–65`).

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
   processing chains A (each live run of a track that makes a near-window
   piece is a chain of its own, §4.7.8) and background runs G (running now,
   of an output that is no forecast track's), every active job and every
   background run progresses at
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
    capacityShare: number | null,   // ProcessorBudget.leftKnown(): null when the host's load is unknown (round 3, §4.11)
    capacityKnown: boolean,         // ProcessorBudget.availability()?.known === true
    penalties: [{ others: number, penalty: number, measured: boolean }],
                                    // ProcessorBudget.penaltyFor(k) for k = 0 .. |running set| + tracks − 1 (round 3, §4.4.4)
    background: {
      outputs: string[],            // the running set's entries whose output is no forecast track's, as a multiset (round 3, §4.4.4)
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
   `this.#host.runningOutputs()`; `background.outputs` are its entries whose
   output is no forecast track's (`tracks[].id`), as a multiset; every run of
   a track's output is that track's work, scheduled by the forecast
   (§4.7.8) and never background (round 3, §1.3 facts 4–5: kept for the whole
   schedule, one or two handoff runs of the copied picture held the
   soundtrack's tail for 533–2602 s; this replaces the "less one entry per
   track" of review round 1, finding 2, whose second run is now a chain of
   its track); `background.costSecondsPerSecond` the sum of
   `encodeCost.loadOfOutput(o)?.costSec` over them, null when any is not
   finite and positive; `penalties` from `this.#host.processor.penaltyFor(k)`
   for k from 0 to `running.length + tracks.length − 1` (the most chains at
   once: every background run, every live run of a track, and one more chain
   per track); `capacityShare` from `this.#host.processor.leftKnown()`
   (§4.11); memory `this.#host.encodeInputs?.memoryOf?.() ?? null`, the ledger
   and its rule (§4.2.3), passed on unchanged.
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
 *   summary: { intervals: number, effectiveIntervals: number, intrinsicIntervals: number,
 *     effectiveSeconds: number, intrinsicSeconds: number, maxMachineShare: number | null } }}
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
6. Round 3: `summary` also sums the length of each interval by the model
   that served the processor in it: `effectiveSeconds` (model `effective`)
   and `intrinsicSeconds` (model `intrinsic`), in seconds of the schedule; an
   interval with no processing stage adds to neither, and the step to
   `t = Infinity` adds nothing (`resource-schedule.js:271–279`, where the
   interval counts are kept). An interval count says how many events there
   were, not for how long a model served: at 20:41:59.435 most of 704
   intervals were copy and opening stages of tail runs (§1.3 fact 8).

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
   holding piece's completion). Round 3: `holdingRun` is given only for a
   hold whose `stage` is `window` (item 9); a tail hold gives `holdingTail`
   instead.
7. The comment at `:607–620` and the file doc (`:1–20`) say what is shared and
   how (§2); "which this does not model (audit 7.4)" is removed.
8. Round 3, a live run is its track's work (§1.3 facts 4–5). In
   `scheduleProduction` (`:1865`), each live run of a track (`facts.runs[k]`)
   whose stretch holds at least one near-window piece to make (`toMake`) gets a
   chain of its own: id `<track id> run <k>`, `output` the track's id, and the
   track's `service` entry under that id too. `trackChain` (`:1967`) gains a
   parameter `only` (that run, or null for the track's main chain):
   1. With `only`, the chain walks the pieces inside `only`'s stretch
      (`holdsPiece(only, job)`) in media order, exactly as a live run's pieces
      are walked today (first piece `all([until(openingRemainingSeconds),
      copyDone])`, the packets inputs and their exchange, a new run where a
      packets run ends); `facts.runs` is `[only]`, no prepared stretch and no
      tail. It releases `only`'s hold after `only`'s last piece when `only` ends
      inside the window (`ends` judged over all the track's window jobs, as
      `held` is today), and each hold it takes for a piece it makes.
   2. The main chain walks the pieces outside every run that has a chain.
      Before the first such piece that follows a run's stretch, it yields
      `{ kind: "after", chain: "<track id> run <k>" }`, so a new run is still
      admitted when the piece before it is made. Before its tail it yields
      `after` for every run chain of the track, so the tail still follows the
      window.
   3. Every hold that today comes back at the chain's end (a run reaching
      past every window piece, a `heldInputs` entry whose piece is not in the
      window) comes back at the end of the main chain, after the tail, as
      today. The main chain does not release a hold a run chain released.
   4. A live run whose stretch holds no window piece to make has no chain: its
      pieces are tail pieces, made by the tail's one processing stage (L6).
   With one live run in the window and nothing after it, the times are those
   of today's one chain; with two runs alive, both produce from the snapshot
   and the running set has two entries of the output while both do.
   5. Round 3, review round 1, finding 1: a suspended run. Facts (code at
      392e8f80):
      1. A run whose stretch holds a near-window piece to make can be
         suspended. `shareTheMachine` pauses every live run whose head's band
         is less urgent than the leading band (`EncodeOrchestrator.js:840–850`)
         unless `PauseRule` lets it run beside the leader. A band is urgent
         only within the viewer's allowance, `minimumBufferFrom`: the piece
         length (`segmentDurationSec`, by default
         `DEFAULT_SEGMENT_DURATION_SEC` 4 s, `wire-outputs.js:98`) plus
         the worst supply wait (`supply-margin.js:212–231`,
         `wire-outputs.js:1059–1062`; `PriorityMap.js` `pointAt`: `urgent:
         distance < allowance`), and urgent bands compare equal
         (`compareUrgency`, `EncodeOrchestrator.js:49–53`). The forecast's
         near window is `lookaheadSeconds` 120 s ahead of the position
         (`playback-readiness.js:299`; the readiness lines of design §1.3).
         A run whose head lies in the window past the allowance is therefore
         behind an urgent run of another output, and can be paused.
      2. The suspension already reaches the run facts from its one owner, the
         run's state: `runIsStopped(run)` is `run.state ===
         ENCODE_RUN_STATE.SUSPENDED` (`wire-outputs.js:640`), and the run's fact
         `state` is then `"stopped"` (`ViewerRequests.js:1469`).
         `liveRunsOf` keeps suspended runs, sorted by `from`
         (`encode-run-state.js:495–508`); `runningOutputs()` leaves them out
         (`EncodeOrchestrator.js:582`).
      3. A run chain stops at its first piece to make with
         `encoder-run-stopped` when its run's state is `"stopped"`
         (`playback-readiness.js:2123`), before any stage on the processor or
         the copy service. So a suspended run never produces in the schedule
         and never takes a penalty entry. At fa8e6a4d the track's one chain
         met the same check at the same piece, after the track's earlier
         pieces. `fail` keeps its reason whatever the time it is reached, so
         the answer was the same.
      Decision: a suspended run keeps its chain. Its state stays the one fact
      that says it is suspended, and the forecast answers
      `encoder-run-stopped` with the track and the run's first window piece to
      make, as before round 3. Walking it after the track's earlier pieces
      would give the same answer at a later time of the schedule, and
      nothing reads that time. When the forecast may answer with a time for a
      suspended run, rather than `encoder-run-stopped`, is the coordinator's
      separate task on `encoder-run-stopped` (tasks.md task 16).
      The penalty table, `running.length + tracks.length` entries (k = 0 ..
      `running.length + tracks.length − 1`, §4.4.4), covers every chain that
      can be on the processor at once:
      - each background run (in the running set);
      - each run chain of a run that is not suspended (in the running set,
        as an entry of its track's output);
      - one main chain per track.
      A suspended run's chain never reaches the processor (fact 3).
      Probe (planner, `predictPlaybackReadiness` on plain values at
      392e8f80, the fixtures of `forecast-resources.test.js`): the picture
      has pieces of 1 s and 2 s, cost 0.5. Run A (piece 0) is producing and
      run B (piece 1) is suspended. The table has 2 entries (running set
      `[video]` plus one track), the penalty for 1 other is 1.25. The answer
      is `encoder-run-stopped`, `unavailableRun` `{ trackId: "video",
      segmentIndex: 1 }`, not `processor-allocation-unavailable`, and the
      same with a third piece after B's stretch. With B producing and a table
      of 3 entries, the delay is 1.25 s (the round-3 scenario "Two runs of one
      output are alive").
9. Round 3, tail holds name the tail (§1.3 facts 1–3). `constrain` (`:876`)
   gains `stage` (`"window"` or `"tail"`), kept in `holding` and returned in
   `holdingBy.stage`. Every constraint of `scheduleTailSourceRanges` (`:1479`)
   and `scheduleTail` (`:1661`, `:1668`, `:1699`) passes `"tail"`; the others
   `"window"`. The tail's source, production and delivery constraints name, as
   `segment`, the tail's first piece not made: `tailPlan.plans.get(trackIndex)
   .segmentIndex` (`tailRunsOf` `pieces[0]?.index`, `:2281`), null where no
   tail piece is mapped; `scheduleTailSourceRanges` keeps its
   `request.segmentIndex`, a piece of the tail. `trackChain` keeps of the tail
   processing stage (`:2138–2139`) `{ productionStart, finishedAt, work:
   tail.work, model: answer.model, running: answer.running }`. The result
   gives, for a hold of kind `production` and stage `tail` whose track has a
   tail stage, `holdingTail: { work, productionStart, finishedAt,
   processorModel, processorSpeed: work / (finishedAt − productionStart) when
   finishedAt > productionStart, else null, runningOutputs: running,
   background: [...resources.processor.background.outputs] }`.
   `holdingProduction` (`:1088`) is looked up only when `holding.stage` is
   `window`.

### 4.8 Log line (field check)

`#sayHolding` appends, for a held production with `holdingRun`:
`; processor <model> <speed>x with <n> running` and, when
`memoryWaitSeconds > 0`, `; memory admission waited <s>s`. The
`playback readiness` line carries `resourceAllocation` and
`unavailableResource` with the rest of the forecast (`:1261`).

Round 3 (§1.3 facts 1–5, 8):

1. A hold whose `holdingBy.stage` is `tail` is said as the tail's, never as
   a piece of the window (`ViewerRequests.js:1501–1517`):
   `the <kind> of the tail of <track>[ from #<segment>] in <at>s against <ahead>s of media before it`,
   followed by the source clause as today (`, its input still downloading`
   and ` until <s>s by the torrent's queues|the measured download rate`), and,
   for kind `production` with `holdingTail`:
   `; tail work <work>s from <productionStart>s to <finishedAt>s; processor <model> <speed>x with <n> running; background <outputs joined by ", " | none>`.
   ` from #<segment>` is left out when `segment` is null. No `; run` clause is
   said for a tail hold. Numbers as the line says them today (`toFixed(2)`,
   `?` when not finite); `<model>` is `holdingTail.processorModel`. The key that
   suppresses a repeated line (`:1488`) includes the stage.
2. The `playback readiness` line gains (all plain values, said with the rest
   of the forecast at `:1322–1343`):
   1. `background`: `input.resources.processor.background`, `{ outputs:
      string[], costSecondsPerSecond: number | null }`, or null where no
      processor facts are given. It lists the runs the schedule charges as
      other outputs' work; an output of a forecast track in it is a defect.
   2. In each `tracks[]` entry, `readingScope`: the outputs of the scope the
      track's rate was summarized in (`track.readingScope.outputs`), sorted,
      or null; and `readingsByScope: { summarized, otherScope, noScope }`:
      of the output's measured readings taken up to the snapshot
      (`trackRateReadings`'s `taken`, `ViewerRequests.js:187`), how many were
      summarized (the chosen scope), how many have another scope, and how many
      have none (`scopeOutputs` null or absent). `trackRateReadings` returns
      these counts beside `summary`, `scope` and `captures`; zeros where no
      reading was taken. The share of readings of no scope is
      `noScope / (summarized + otherScope + noScope)`.
   3. `resourceAllocation.effectiveSeconds` and `.intrinsicSeconds` (§4.6
      item 6) beside the interval counts.
3. Field check on the Home Assistant host, for a film whose picture is copied
   and whose soundtrack is encoded (the film of §1.3 serves), and again for
   a film whose picture and soundtrack are both encoded when the quality offer
   offers an encoded height for one (`transcode: … offering …` lines). Log
   window copied whole; for each item, the log lines it rests on:
   1. Every `playback held` line held by a tail says the tail form of item 1
      with `; processor` and `; background`; none says `; run`.
   2. No `background` of a `playback readiness` line lists an output of a
      forecast track, in particular while `encode-plan` lines of the picture
      say `keep` (two runs alive).
   3. For each tail hold: its `<speed>x` against the same track's
      `readings.workRateValue` in the next `playback readiness` line whose
      track entry's `readingScope` has `<n>` entries (`<n>` already counts
      the background's runs beside the active chains, `resource-schedule.js:335`
      at 392e8f80); and for each window hold, its `<speed>x` against the
      speed reading of the run that made that piece (the `encode-run … first piece`
      line holds the run's open and is no reading, torrent-tv/meta#247).
      Both numbers and their ratio are reported; with picture and soundtrack
      running together, and again after one of them ends.
   4. `readingsByScope.noScope` over all readings, per track, and
      `effectiveSeconds` against `intrinsicSeconds`, reported per forecast.
   5. No forecast has `capacityShare` 1 with `capacityKnown` false; after a
      `host-load: ignored a reading` line, a forecast that needs an intrinsic
      interval answers `processor-allocation-unavailable` (§4.11).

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

### 4.10 Round 3: steps, in order

Each step one commit passing the pass/fail command of `tasks.md`:

1. §4.11: `ProcessorBudget.leftKnown()`; `ViewerRequests` passes it as
   `capacityShare`.
2. §4.4.4: background is the running set's entries of outputs that are no
   forecast track's; penalties up to `running.length + tracks.length − 1`.
   §4.7.8: a chain per live run that makes a window piece. One commit: either
   half alone changes every forecast with two runs of one output.
3. §4.7.9 and §4.8 item 1: `stage`, the tail's first piece, `holdingTail`,
   the tail form of the held line.
4. §4.6 item 6 and §4.8 item 2: seconds per model, `background`,
   `readingScope`, `readingsByScope` in the readiness line.
5. §4.9: `docs/playback-start-forecast.md` "Shared resources" says what
   background is (other outputs' runs only), that each live run of a track
   is its own chain, the tail hold's line, the fields of item 4 and that an
   unknown share of the machine is named; the `patch` changeset says the same
   in one sentence each.
6. Review round 1 (proxy#120, head 392e8f80):
   - finding 3: `delete forecast.holdingTail` beside `delete
     forecast.holdingRun` (`ViewerRequests.js:1371`), so that the page's
     progress answer keeps its fields (proposal, "Impact": no contract with
     the browser changes);
   - finding 5: the comments at `playback-readiness.js:677–678`, `:1861–1863`
     and `:1968` say "a main chain per track and one per live run that makes a
     window piece", as `docs/playback-start-forecast.md:259–273` does;
   - finding 1: a comment at the run chain's `encoder-run-stopped` check
     (`playback-readiness.js:2123`) says that a suspended run's chain stops
     there, before any resource (§4.7.8 item 5);
   - finding 2: the docs and changeset sentences of §4.12.
   No behaviour changes except finding 3's.

### 4.11 `services/encode/ProcessorBudget.js` — an unknown share is named (round 3, AC-4)

`ProcessorBudget` is the one owner of what the processor gives encoders
(its file doc, `:1–20`). It gains:

```js
/**
 * The share of the machine an encoder gets now, or null where the host's load
 * is unknown (no reading yet, or the latest one not a share of the machine,
 * `HostLoad.js:750`): a forecast names an unknown capacity rather than taking
 * the whole machine (torrent-tv/meta#257 round 3).
 * @returns {number | null}
 */
leftKnown() {
  const availability = this.availability();
  return availability?.known === true ? leftForEncoders(availability) : null;
}
```

`left()` stays as it is: the encoders' plan (`speedForOutput`,
`EncodeCost.js:458`) and the quality offer read it and must always have an
answer (`speedForOutput` doc), which is not this decision.
`ViewerRequests.#resourcesOf` (`:1408`) passes `capacityShare:
processor.leftKnown()`. The scheduler already names a capacity that is not a
finite number in an intrinsic interval: `processor-allocation-unavailable`,
term `capacity` (`resource-schedule.js`, `ratesOf`), with the chain's track
and piece (`scheduleProduction`'s `owners`); an effective interval needs no
capacity (§2 item 1), so a forecast whose every processing interval is
effective still answers. The reason is in the server's table already
(`tasks.md`, "Server: viewer text of the forecast's reasons"). Field reading:
§1.3 fact 9; the start (20:44:06.196) and the seek release (20:46:50.776) were
answered on capacity 1 taken for an unknown one.

Why availability becomes unknown (22 ignored readings over 100 % of the
machine in 15 minutes, §1.3 fact 9) is a measurement defect of `HostLoad`, not
of this change; it is reported to the coordinator for a task of its own.

### 4.12 Round 3, review round 1, finding 2: what the encode orchestrator is told

Facts (392e8f80): `ViewerRequests` tells the encode orchestrator, after each
forecast, the piece a production hold waits for:
`noteViewerWaiting(consumer, holding?.kind === "production" ? { address:
holding.track, index: holding.segment } : null)` (`ViewerRequests.js:1367–1369`).
`#runAViewerWaitsFor` takes the live, not suspended run whose stretch
covers that index (`EncodeOrchestrator.js:867–877`). `shareTheMachine` judges
that run's shortfall before the map's leader, with need Infinity
(`:829–832`). The shortfall decides the speculative download hold
(`wire-outputs.js:754–783`), whose reason then says `with a viewer waiting for
its #<n> by the start forecast`. The pause verdicts compare each run with the
map's leading band, not with this run (`:837–856`). At fa8e6a4d a tail hold
sent the near window's last piece. When that piece was made, no live run had
its head at or before it (`index < run.head`, `:870`), and the map's leader was
judged.

Decision: a hold of kind `production` tells the orchestrator its piece at
either stage. For a tail hold that is the tail's first piece not made
(`holdingBy.segment`, §4.7.9), and the run making it is the run the viewer
waits for. A tail hold with no mapped piece (`segment` null) tells no piece:
`noteViewerWaiting` reads a non-integer index as no wait (`:686–690`). Holds of
kind `source`, `delivery` and `position-not-held` tell no piece, as before.
Reason: the product rule "the viewer must see playback without
interruption … prepare data until it can, then play" (meta `AGENTS.md`,
"Product rules"). A tail hold by production says that the start waits for
the encoders' work on the tail. The orchestrator judges the shortfall of the
run the viewer waits for first ("a run making a piece the start forecast
holds a viewer for needs all it can make", `EncodeOrchestrator.js:827–829`),
and that shortfall decides only whether fetching ahead pauses to leave the
processor to the encoders (`wire-outputs.js:754–783`); which run is paused
still follows the map's leading band (`EncodeOrchestrator.js:837–856`). Told the window's last, already made piece,
the orchestrator could not see a wait the forecast had measured. No code
changes. `docs/playback-start-forecast.md` says it in one sentence, and the
`patch` changeset says it.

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
4. A4 Memory held outside the forecast's tracks, and background runs (runs
   of outputs that are no forecast track's, §4.4.4), continue
   through the horizon. The forecast cannot see their end; an admission that
   only their release could give is `encoder-memory-release-unknown`, not a
   guessed time. The same holds for the owners of a file (§4.2.3): a forecast
   track's output is forgotten only once it is gone (`forgetEncodingOfGone`,
   `EncodeRuns.js:771–772`), which it is not while its viewer waits, so the
   ledger's `ownedFiles` change in the schedule only by admissions.
   Round 3: a run of a forecast track's output is not under A4. Its stretch's
   end is known (`#runFactsOf`, from/to of each live run,
   `ViewerRequests.js:1435`), and it is scheduled as its track's work
   (§4.7.8); held as background through the horizon, such runs held the
   soundtrack's tail for 533–2602 s in the field (§1.3 facts 4–5).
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
5. L6 (round 3) A live run whose stretch holds no near-window piece to make
   has no chain: its pieces are tail pieces, made by the tail's one processing
   stage, one entry of the running set (§4.7.8 item 4). Two runs of one output
   handing off inside the tail are then one entry while both are alive: the
   tail is charged less contention for the length of the overlap, never more.
   Measured by the `encode-plan` `keep` lines of runs beyond the window
   against the tail clause's `with <n> running` (§4.8 item 3.3).

## 7. Not changed

The download service and source arrivals, the link schedule, the browser's
processing, the continuity constraints and the result's other fields.
