# Proposal: The encode plan prices a start with the road its run will be given

Issue: torrent-tv/meta#478. Research: meta
`research/encode-plan-churn-2026-12-13.md`, referred to below as "the research
note", its facts and readings by number.

## Why

On 2026-12-12 Firefly S01E01 stalled twice in 8 minutes on a video track that
is only copied (`video-only:v=0/copy`), and on a paused page the proxy went on
starting and stopping ffmpeg several times a second: `endings … stopped=9835 …
complete=482` at 19:03:27 UTC for a process started at 18:17:56 (issue fact 3).
Runs were stopped after 198–353 ms with 0 segments, before the host's measured
1.09 s from a start to a first piece (issue facts 3, 5).

The research note replayed `planEncoders` on the logged states of 2026-12-12
19:03:27.931 and 2026-12-13 04:00:00.214 and found:

1. With unchanged inputs the plan stops or moves the three live one-segment
   runs at every age from 0 to 5000 ms (readings 12, 13). The issue's
   hypotheses H1 (a run without a speed reading), H2 (the audio track's span)
   and H3 (coverage changing between plans) are refuted (readings 14–16).
2. The plan prices every start and every move as reaching the end of the film:
   a fresh encoder gets no `through` (`EncodePlan.js:458`, `:540`), which
   `priced` makes `+Infinity` (`:293`); a moved run gets
   `through: Number.POSITIVE_INFINITY` (`:469`, `:535`); starts placed earlier
   in the gap finder's pass get `+Infinity` roads (`:1215`).
3. The run the executor then makes from that start or move ends where its
   copied input ends: `inputEnd = admittedInput.to` (`EncodeRuns.js:993`),
   `to: runEnd` (`:1149`), `run.fixedEnd = true` (`:1329`), and a live
   `fixedEnd` run is priced as reaching only its `to` (`roadEndOf`,
   `EncodePlan.js:92–95`). On both dates every admitted input held one segment
   (research note facts 6, 8, 9).
4. So a start or move is priced with an infinite road and the run it becomes
   is priced, on the next plan, with a road of one number. A move of a young
   run to the unmade behind zone (`#0`) is scored as sweeping the whole film;
   with it, a kept one-segment run is "no worse off without it"
   (`EncodePlan.js:616–624`). The next plan sees the one-segment run that was
   really made, and decides the same way again.
5. A scratch copy of `EncodePlan.js` that prices a start or move at `at` with
   the road the input gives (`at` itself on these dates) keeps all three runs
   on both logged states, and in a closed loop of 16 plans keeps each run until
   it ends and starts the next numbers, with no stop and no move (reading 19).

For the viewer: a copied picture the host can make at many times realtime
stalls, and a paused viewer's proxy spends its processor starting and killing
ffmpeg (`host-load: … proxy=42-58%`, issue).

## What changes

- `services/encode/EncodePlan.js`: `planEncoders` takes
  `roadFrom(at) => number`, the last number the executor's input would let a
  run started at `at` reach. Default `() => Number.POSITIVE_INFINITY`, which is
  today's price. Every start and every move at `at` is priced with the road
  `min(roadFrom(at), the end of the action's own stretch)` when `roadFrom(at)`
  is finite, and `+Infinity` when it is not, in the enumeration, in
  `encodersOf`, in the gap finder's earlier placements, and for the gap a run
  standing on made film is offered. Start and move actions carry that road as
  `road`.
- `services/encode/EncodeInputs.js`: `roadFrom(output, at)`, a read-only
  answer: `+Infinity` for an output whose inputs are packet inputs; the `to`
  of a prepared stretch that holds `at` and starts at `at` or `at - 1`;
  otherwise `at`, the least any original input is admitted with.
- `services/encode/EncodeRuns.js`: `roadFromAt(address, at)` asks the inputs
  of the session `makeRunOrRefusal` would build on, and bounds a finite answer by
  `InputFailures.boundFor`, the same two terms `#startEncodeRun` bounds a run
  by.
- `services/encode/EncodeOrchestrator.js`: takes `roadFrom(address, at)` and
  passes `(at) => roadFrom(address, at)` and its own clock to `planEncoders`; the
  `encode-plan on …` line prints each start's and move's `road`; a run stopped
  or moved before it wrote anything says, in its stop reason, which plan inputs
  changed since it started.
- `services/server/wire-outputs.js`: wires `roadFrom` to
  `parts.encodeRuns.roadFromAt`.
- `docs/encode-architecture.md`: what a start is priced to reach, and the new
  parts of the two log lines.
- A changeset (`fix`).

## Impact

- Copied original inputs: starts and moves are priced with the road their
  runs get, so the plan's decision is the one it repeats on the next plan.
- Packet inputs and outputs without encode inputs: `roadFrom` answers
  `+Infinity`, the price they have today.
- Plan cost: one memoised answer per candidate position per plan, two `Map`
  reads each; the enumeration is unchanged.

## Out of scope

- How long a copied stretch is. On both logged dates every video input was
  sized to one segment because its target size was 0 bytes; that is a
  separate defect (design §6) with its own issue.
- A move to a position whose input is not prepared still stops the working
  run and makes nothing that pass (research note, "What it does NOT change",
  item 2).
- The road of a live packet-input run (`roadEndOf` gives `+Infinity` to any
  run that is not `fixedEnd`), the deadlines, the contention model, the behind
  zone as a candidate and the stop rule `worseWithout`: unchanged.
- The proxy's memory growth (torrent-tv/meta#477) and the torrent thread's slow
  reads (issue, "Out of scope").
