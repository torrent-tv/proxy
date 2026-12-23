# Design: The encode plan prices a start with the road its run will be given

Line numbers are at proxy `origin/main` `1fa0adf3`; re-locate by name. Log
anchors are line numbers of
`/Users/silentimp/Work/torrent-tv/logs/session-logs-2026-12-13-ttv477-census/proxy-census-3h.log`
("census log", proxy 2.107.127) and
`/Users/silentimp/Work/torrent-tv/logs/session-logs-2026-12-12-firefly/proxy.log`
("12-12 log", proxy 2.107.123), local only, never committed. "The research
note" is meta `research/encode-plan-churn-2026-12-13.md` (torrent-tv/meta#478);
its facts and readings are cited by number.

## 1. Facts

### 1.1 What the plan prices

1. `latenessOf` lets an encoder reach a number only when
   `encoder.at <= index <= encoder.through` (`EncodePlan.js:897`).
2. `priced` gives an encoder without `through` the road `+Infinity`
   (`EncodePlan.js:290–294`).
3. A fresh encoder in the enumeration is pushed without `through`
   (`EncodePlan.js:456–459`); so is a fresh encoder in `encodersOf` (`:538–541`).
4. A live run placed at a position other than its head gets
   `through: Number.POSITIVE_INFINITY` (`EncodePlan.js:469`); so does a live run
   `encodersOf` places away from its head (`:535`), which covers the gap a run
   standing on made film is offered (`:550–563`) and the moves `worseWithout`
   prices (`:571–575`).
5. The gap finder prices starts placed earlier in the same pass
   (`alsoPlaced`) with `+Infinity` roads (`EncodePlan.js:1215`).
6. A live run left at its head is priced with `roadEndOf(run)`: its `to` when
   `fixedEnd` is true, otherwise `+Infinity` (`EncodePlan.js:92–95`, `:469`,
   `:493`, `:535`).
7. A start or move action carries `to: stretchAt(at)`, the end of the unmade
   and unclaimed stretch from `at` (`EncodePlan.js:579–582`, `:592`, `:605`),
   later cut at the next placed action's start (`:669–719`).

### 1.2 What the executor makes of a start

8. The orchestrator carries out a move as a stop and a start, and a start as
   `makeRun({ address, from, to })` (`EncodeOrchestrator.js`);
   `wire-outputs.js` sends it to `EncodeRuns.makeRunOrRefusal`.
9. `#startEncodeRun` bounds the run by the plan's `to` and the input failures
   (`mayReach = this.#inputFailures.boundFor(...)`, `EncodeRuns.js`),
   takes the input with `encodeInputs.take(session, inputStart, mayReach,
   startIndex)` and makes no run when it answers null.
10. `take` answers a prepared result only; otherwise it begins or continues the
    preparation and answers null (`EncodeInputs.js:258–300`). A prepared
    stretch longer than the new `to` is narrowed to it (`:270`, `:483`).
11. For an original input the run ends at the admitted stretch:
    `inputEnd = admittedInput.original ? admittedInput.to : startIndex`
    (`EncodeRuns.js:993`), `runEnd = inputEnd` (`:1032`), `to: runEnd`
    (`:1149`), `run.fixedEnd = true` (`:1329`). The orchestrator claims that
    stretch only (`EncodeOrchestrator.js:1254`).
12. `#admitStretch` chooses the end of an original input's stretch from
    `floor` (the piece the start is for) up to the request's `to`: the longest
    end whose bytes are present and fit the target size (copy rate times this
    output's open, `#sizingFor`, `EncodeInputs.js:386–391`) and the memory room
    (`:593–760`). With no target it is `floor`
    (`let end = target === null || this.#heldRanges === null ? floor : …`,
    `:671`). Its documentation: "One piece is the least it runs with"
    (`:587–588`). It needs container resolutions and held-range reads, both
    asynchronous (`at`, `:607–620`; `#present`, `:763–790`).
13. `readsOriginal(output)` answers whether this output's last resolved input
    was its original file, or undefined before any was resolved
    (`EncodeInputs.js:176`). A packet input's run is not `fixedEnd`
    (`EncodeRuns.js:1325–1329` sets it only `if (admittedInput.original)`).

### 1.3 Field and replay

14. Census log, 04:00:00.029: the input of the run at #154 chose one segment,
    `"targetBytes":0, "minimumMemoryBytes":0, "reservedMemoryBytes":0,
    "openSeconds":0`, its only probe `{"end":155,"limitBytes":0,
    "result":"size","bound":"target"}` (line 393414).
15. All 125845 `encode input selection` lines of the video output in the
    census log carry `"targetBytes":0` and `"openSeconds":0`; 124435 of them
    end with a probe bound `"target"` and `"memoryBytes":0`
    (`grep 'encode input selection of .*video-only' … | grep -o …`, counted
    2026-12-13).
16. The plan of 2026-12-13 04:00:00.214 printed `stop #?..#?, move #0..#1,
    move #156..#876` (research note fact 7): the move to the behind zone
    carried `to` #1 while `latenessOf` priced it with `+Infinity` (facts 4, 7
    above).
17. Readings 12, 13, 18 and 19 of the research note: the logged states stop or
    move the three runs with unchanged inputs at every age; a closed loop makes
    0 segments in 16 plans; the same copy of the plan with
    `through: roadFrom(at)` and `roadFrom(at) = at` keeps the three runs on
    both dates and, in the closed loop, starts #156, #157, #158 … with no stop
    and no move.

## 2. Cause

The plan's model of a start differs from the run the executor makes of it.
The plan prices a start or a move as reaching the film's end (facts 2–5); the
executor gives a copied-input run the admitted stretch bounded by the action's
`to` (facts 9–11); the next plan prices the run that exists with that true road
(fact 6). With a one-segment stretch, a kept run reaches one number while a
moved one is priced as reaching every number to #876, so moving or stopping a
young run always scores better, and the decision is retaken on the run that
really exists. The plan has no fixed point (research note, "Root cause").

Fact 16 shows the plan contradicts even its own action: the move it prices as
reaching #876 carries `to` #1. So the road has two bounds, and the plan must
price both: the admission's end and the action's own stretch end.

## 3. Decision

### 3.1 The road of a start is asked, not assumed

`planEncoders` takes `roadFrom: (at) => number`, default
`() => Number.POSITIVE_INFINITY`. Inside one call, a memoised
`roadOfStart(at)` is:

| `roadFrom(at)` answers | road |
| --- | --- |
| `+Infinity` | `+Infinity` |
| a finite number `r` | `min(max(at, r), stretchEnd(at))`, where `stretchEnd(at)` is `stretchAt(at)`, or `+Infinity` when `stretchAt(at)` is `-1` |
| anything else (not a number) | `at` |

`roadOfStart(at)` is the `through` of every fresh encoder and every live run
placed away from its head: the enumeration (`:456–459`, `:469`), `encodersOf`
(`:535`, `:538–541`), and the gap finder's `alsoPlaced` roads (`:1215`, passed
into `gapFinderFor` as a parameter). `stretchAt` is defined before the
enumeration so `roadOfStart` can use it. Start and move actions carry
`road: roadOfStart(at)`. Nothing else in the score changes: `latenessOf`,
`cheaperThan`, the ranks, `neverSec`, `worseWithout` and `roadEndOf`.

The bad-input row is `at` because `at` is the least any original input is
admitted with (fact 12); `+Infinity` there would bring back the fault.

### 3.2 One owner: the input admission

The admitted stretch is `EncodeInputs`' fact (fact 12); the failure bound is
`InputFailures`' (fact 9); the session a start is built on is `EncodeRuns`'
(`makeRunOrRefusal`). The plan asks; it keeps no copy.

`EncodeInputs.roadFrom(output, at)`:

1. `readsOriginal(output) === false` → `+Infinity`: a packet input's run is not
   `fixedEnd` and is priced `+Infinity` when live (facts 6, 13).
2. A request of this output keyed at `at` or at `at - 1` (the keyframe-before
   start, `EncodeRuns.js:720–727`, `:976–977`) whose `result.kind` is
   `"result"`, with `result.from <= at <= result.to` → `result.to`.
3. Otherwise → `at`.

It reads `#original` and `#requests` and nothing else: it creates no request,
calls no `#prepare`, reserves no memory, logs nothing.

`EncodeRuns.roadFromAt(address, at)`: the session `makeRunOrRefusal` would use (the
lookup is moved into one private method used by both); none, or no
`encodeInputs` → `+Infinity`; else `r = encodeInputs.roadFrom(session, at)`;
a finite `r` is returned as `this.#inputFailures.boundFor(address, at, r)`.

`EncodeOrchestrator` takes `roadFrom(address, at)` (default `+Infinity`) and
passes `(at) => this.roadFrom(address, at)` to `planEncoders`, beside
`contentionPenaltyFor`. `wire-outputs.js` wires it to
`parts.encodeRuns.roadFromAt`.

The orchestrator also passes `now: this.now()`. Today `planEncoders` reads
`Date.now()` (`EncodePlan.js:158`) while a run's age comes from its own
injected clock (`EncodeRun.js:323`, `:520`); both are `Date.now` in the
proxy, so nothing changes there, and the orchestrator test of AC-3 can run on
one fake clock.

### 3.3 Why `at` when the stretch is not prepared, and why that is not chosen

- A run is made only from a prepared input (facts 9, 10). For every start the
  executor can carry out this pass, row 2 holds and the price is the run's
  exact road, up to the cut at the next placed action (fact 7), whose numbers
  that next action reaches in the same arrangement.
- A start whose input is not prepared makes no run this pass, and the plan's
  price of it decides only whether to ask for it. Its stretch is not known
  before resolutions and reads that are asynchronous (fact 12). The admission
  guarantees `at` and nothing more (fact 12). On both logged dates `at` was
  also the exact answer: the target was 0 bytes (facts 14, 15), and
  `longest(0)` finds no end past `floor`, since every longer stretch has more
  than 0 bytes (`EncodeInputs.js:654–665`, `:671`).
- The run that is later made is priced with its true road, which is `at` or
  longer. Reality at or above the price can only make a kept run look as good
  or better on the next plan. Reality below it (today's `+Infinity`) makes it
  look worse, which is the fault.

### 3.4 Why the plan then holds still (AC-2, AC-3)

Analysis, checked by the replay of fact 17, not proved in general. Let plan
P0 start run X at `p` and plan P1 see the same windows, ready set, `maxRuns`,
speed and costs:

1. X's debt: P0 priced it `spawnOverheadSec + piece`, with
   `spawnOverheadSec = max(0, firstByteWaitSec - 1/rate)` and
   `piece >= 1/rate` for a contention penalty of at least 1, so at least
   `firstByteWaitSec`; P1 prices it `max(0, firstByteWaitSec - age)`
   (`finishesItsPieceIn`, `EncodePlan.js:251–279`), which is not larger.
2. X's road: P0 priced `roadOfStart(p)`; P1 prices `roadEndOf(X)`, the same
   number (§3.3).
3. Moving X to `q` in P1 is priced as a fresh start at `q` plus the kill.
   Where `q` was a candidate of P0, P0 preferred `p` at equal debt; P1 sees `p`
   cheaper and `q` dearer. Stopping X (`worseWithout`) leaves `p` to nobody,
   and `p` was proposed because nobody reached it in time. The candidates of
   P1 can differ from those of P0, because the gap finder counts X as placed;
   that case is what the replay and the orchestrator test check.

The speed in force changes when X's second piece closes for a picture (the
first piece holds the run's open and gives no reading, `EncodeRun.speedX` is 0
before; torrent-tv/meta#247), which is after the span AC-3 is about.

### 3.5 What the field log shows

1. `encode-plan on <address>: start #154..#876 road #154, …` — each start and
   move prints ` road #<n>`, or ` road end` for `+Infinity`. Fixed: one plan
   line per start, not a `start, start, start, stop, stop, move` cycle. For a
   copied input whose stretch is prepared, the road equals the `to` of the
   `encode-run #<from>..#<to>` line made from it. For a packet input the road
   is `end`. For a start whose input is not prepared yet the road is `#<at>`,
   the least the admission guarantees (§3.2), and the run's `to` may lie
   later.
2. A stop or move of a run whose `head` equals its `from` (it wrote nothing)
   appends to its reason, and so to its `encode-run stopped … (0 segment(s))`
   line (`EncodeRun.js:1076–1079`):
   `; it wrote nothing in <age>ms, and the plan's inputs since it started are unchanged`
   or `… are changed: <list>`, the list naming each of `windows`,
   `ready <a>→<b>`, `maxRuns <a>→<b>`, `speed <a>x→<b>x`,
   `firstByte <a>s→<b>s`, `kill <a>s→<b>s` that differs. A run the plan did
   not start appends `; it wrote nothing, and the plan did not start it`.
   AC-5 is then one `grep` on the HA log: no `(0 segment(s))` line with
   `inputs since it started are unchanged`.

   The basis is taken in `#reconcileOne` and stored per run at a successful
   `#start` (a `WeakMap`): `JSON.stringify(windows)`,
   `coverage.stats().ready`, `maxRuns`, `speedX`, `firstByteWaitSec`,
   `killCostSec`. The ready count stands for the ready set: a set that lost one
   number and gained another reads unchanged (limit of this line).

## 4. Principle

Model–plant consistency: a decision is scored by the outcome of the action
the executor actually carries out, so the decision taken again on that outcome
is the same decision (a fixed point). One owner per fact: the admitted stretch
belongs to the input admission, the action's stretch to the plan, the failure
bound to `InputFailures`; the plan asks and keeps no copy. When the outcome is
not yet known, the price is its guaranteed lower bound, so later knowledge can
only confirm the decision.

## 5. Alternatives

| Alternative | What it does | Numbers | Verdict |
| --- | --- | --- | --- |
| A. `roadFrom` from the admission (this change) | prices what the executor gives | replay: 0 stops, 0 moves in 16 plans, runs end with their segment (reading 19) | chosen |
| B. Keep `+Infinity` (today) | | stop or move every 4 plans, 0 segments in 16 plans (reading 18); field `stopped=9835 complete=482` (issue fact 3) | the fault |
| C. A minimum age before a stop or move | | #714 was 525 ms old against `firstByte=0.45s` when stopped (research note fact 9): an age at the measured first byte keeps nothing; any other age is a chosen threshold, and the move to #0 still wins once it passes | symptom, chosen number |
| D. Admit inputs to the film's end | executor matches the plan | a copied stretch is finite by design: bounded by memory and copy time (`EncodeInputs.js:584–590`, torrent-tv/meta#158) | not possible |
| E. Price an unknown stretch by a predicted length (median admitted stretch) | | a prediction above the stretch given repeats the fault for that start; every start the executor can carry out has its exact road (§3.3) | adds risk, no gain |
| F. Drop the behind zone as a candidate | | removes the #0 target only (reading 15); the move `#156..#876` of fact 16 is the same fault elsewhere; the behind zone is how spare capacity finishes the file (`docs/encode-architecture.md`) | symptom |

Five answers for A:

1. Viewer: on both logged states a run is kept until its segment is written,
   and the next numbers are started as runs end (reading 19), where today 0
   segments are made in 16 plans (reading 18). Whether the stall span plays
   without a stall is measured on the host (AC-4).
2. Cost to build: one parameter, one read-only method in two classes, two log
   additions, tests.
3. Cost to maintain: the road has one owner; the plan's new term is one helper.
4. Alternatives: the table above.
5. Undo: the default `roadFrom` is `+Infinity`; unwiring it restores today.

## 6. Separate finding: why every copied stretch held one segment

Not fixed here; reported for its own issue. The research note's step 3 names
the memory allowance (4.27–5.27 MB) as the bound; the selection lines say
otherwise.

1. The bound is the target, not memory: the probe's bound is `"target"` with
   `limitBytes` 0, and the memory reserved is 0 bytes, the stretch being read
   from the whole file on disk (facts 14, 15).
2. The target is 0 because this output's open is 0 s:
   `bytes = Math.floor(rate * open.seconds * 1000)` (`EncodeInputs.js:386–391`),
   `"openSeconds":0` in every line (fact 15); census log: all 77
   `opened in …` lines of the video output read `opened in 0.00s`, e.g. run
   #38: `first piece named at 1432ms, 8.842s of film at 6.17x`.
3. The open is 0 because `#noteOpen` divides the first piece by the run's own
   first speed reading (`const speed = run.speedX > 0 ? run.speedX : …`,
   `EncodeRuns.js:1441`), and that reading spans the open itself: its baseline
   is the run's start, working time 0 (`EncodeRun.js:329`, `:784–792`); run
   #38's first reading is `8.842s of film … over 1.432s of its own work`, so
   `1.432 − 8.842/6.17 ≈ 0` (`run-open.js:37`). The method's own comment says
   "the run's own where it closed two pieces" (`EncodeRuns.js:1424–1426`).
4. It sustains itself: open 0 → target 0 → one-segment stretch → each run
   closes one piece → open 0.

The road fix is needed for any finite stretch and does not depend on this.
Fixing the open lengthens stretches and lowers the number of starts per
segment; it does not change which decision the plan takes.

## 7. Out of scope

- The open measurement of §6 and the stretch length.
- A move to a position whose input is not prepared stops the working run
  (research note, "What it does NOT change", item 2).
- Live packet-input runs keep the road `+Infinity` (`roadEndOf`); whether
  their `endIndex` (`EncodeRuns.js:1105–1106`) bounds them was not read here,
  and start and live prices of such runs agree today.
- The cut of a start's `to` at the next placed action (fact 7) is not in its
  price: the cut numbers are the next action's, in the same arrangement.
