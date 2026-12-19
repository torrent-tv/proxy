# Proposal: Allocate the processor, the encode-input copy and encoder memory between the start forecast's jobs

Issue: torrent-tv/meta#257 (parent torrent-tv/meta#185, audit
`meta/research/forecast-atomic-audit-2026-10-24-ttv185.md` §5.2 rows R3, R4,
R7, R8, §6, §7.4). Design: `design.md` beside this file. Code read at proxy
`origin/main` 47ce3b14; line numbers are of that commit.

## Why

The start forecast (`services/viewer/playback-readiness.js`) gives every track
its own processing service and its own copy service, and admits every new run
without looking at the memory encoder inputs already hold:

1. Each track's production is `processing.finish(encodeWork, start)` on that
   track's own rate curve (`playback-readiness.js:715`, `:382`); tracks are
   serialized only against themselves (`trackFinish`, `:603`, `:716`). A picture
   and a soundtrack encoded at once each get the whole processor, and when one
   finishes the other does not speed up. The tail does the same
   (`:1442`).
2. That rate is a wall rate measured beside whatever else ran
   (`ViewerRequests.js:1089`, `SpeedReadings.js:41`): an effective rate with no
   record of the jobs it was measured beside, so it cannot be told apart from a
   rate for another set of jobs.
3. `EncodeCost` already prices each output in seconds of the whole machine per
   second of film on a quiet host (`EncodeCost.js:578–600`), and
   `ProcessorBudget` already gives the share of the machine encoders get and
   the measured contention penalty (`ProcessorBudget.js:63`, `:122`). The
   forecast reads neither.
4. A soundtrack's price is learned from a reading taken beside the picture
   without removing the contention penalty (`EncodeCost.js:1079`), and the
   whole shared reading is also kept as the soundtrack's own alone speed
   (`EncodeCost.js:1052`), which `#loadOfSession` returns first (`:582–585`).
   Used again with the penalty, that price charges contention twice.
5. The copy of each new run's input is charged `bytes / copyBytesPerSecond`
   per track (`playback-readiness.js:1759–1764`), so two copies at once each
   get the whole copy service. The copy rate is the median of whole copies
   measured beside any other copy (`EncodeInputs.js:849`).
6. A new run is admitted when its piece's bytes are held and its track is free
   (`playback-readiness.js:1735–1739`); the memory other runs hold is not
   consulted, as the comment at `:616–619` says. A request refused for memory
   makes the forecast unavailable (`:1729`) although the release that would
   admit it may be in the same schedule.

### Round 3: the field check of 2026-12-19

Proxy 2.108.23 on the Home Assistant host (design §1.3): three held lines
gave delays of 533–2602 s while playback ran without a stop. Each was the
soundtrack's tail, labelled with the near window's last piece; its tail was
slowed by the picture's own handoff runs, counted as background through the
whole schedule. The held lines said nothing of the tail's processor, the log
did not state the background or the reading scopes, and the start and the
seek release were answered on the whole machine where the encoders' share was
unknown.

## What changes

1. One pure scheduler, `services/viewer/resource-schedule.js`, serves every
   track's chain of stages (wait, delay, memory admission, copy, processing,
   memory release) through time, sharing the processor and each copy service
   between the stages active at once and admitting runs against the memory
   left. The near window and the tail of every track go through it.
2. Processor service in an interval is either the effective rate measured in
   exactly that set of running encoders (scope equal), or, otherwise, the
   intrinsic costs shared under the measured capacity and penalty, with the
   machine's use never above its capacity. The two are never combined.
3. Speed readings carry their scope (the running encoders while the reading
   was taken); a reading taken while that set changed has none.
4. `EncodeCost` learns a soundtrack's own cost with the penalty removed and no
   longer files a shared reading as an alone speed.
5. `EncodeInputs` measures the copy service's capacity over busy periods (all
   bytes copied while any copy ran, over that time), states the minimum memory
   of each request refused for memory, and states its allowance and holdings.
6. Memory is admission only, stated by `EncodeInputs` as a ledger with its
   rule (`services/encode/memory-ledger.js`, the code `OriginalInputStore`
   charges and frees by): a new run is admitted when the rule admits its claim
   for at least its first piece, charged only the ranges no part holds yet; a
   hold is released when its run's last piece is made (a packets input with
   its own piece), freeing only what no other hold keeps.
7. A missing cost, capacity, resource identity or release is a named
   unavailable term (`unavailableResource`), never 0.
8. The holding line names the processor service of the piece holding the
   start and the memory wait of its run.
9. Round 3: background runs are only other outputs' runs; each live run of
   a track that makes a near-window piece is a chain of that track and
   leaves the running set when its last piece is made.
10. Round 3: a hold says whether the window or the tail holds it; a tail hold
    names the tail's first piece not made and its processing stage (work,
    start, finish, model, speed, running count, background).
11. Round 3: the readiness line states the background, each track's reading
    scope with its readings counted by scope, and the seconds each processor
    model served.
12. Round 3: an unknown share of the machine is named
    (`processor-allocation-unavailable`, term `capacity`) where an interval
    needs it, from `ProcessorBudget.leftKnown()`; `left()` is unchanged.

## Impact

- `services/viewer/resource-schedule.js` (new), `services/viewer/playback-readiness.js`,
  `services/server/ViewerRequests.js`, `services/server/wire-outputs.js`,
  `services/encode/quality/EncodeCost.js`, `services/encode/EncodeInputs.js`,
  `services/encode/EncodeOrchestrator.js`, `services/encode/EncodeRuns.js`,
  `services/encode/SpeedReadings.js`, `services/encode/ProcessorBudget.js`
  (round 3), `docs/playback-start-forecast.md`, a `patch` changeset.
- No contract with the server or the browser changes: new reasons travel in
  the existing unavailable-forecast `reason` field.
- Out of scope: the container's per-file read queue (no forecast job reads
  through it: encode copies read through the torrent thread,
  `services/server/torrent-pool-ports.js:18–21`); a per-device split of the
  copy service (one copy service is measured today, `EncodeInputs.js:44`);
  the download service between viewers (R1); the browser (R6); the proxy main
  thread (R2).
