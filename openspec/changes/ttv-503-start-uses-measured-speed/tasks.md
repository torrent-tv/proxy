# Tasks: The start forecast uses the speed it has measured

- [ ] 1.1 Test writer: the test plan below, new tests marked `todo` with `AC-15`.
- [x] 1.2 `services/viewer/resource-schedule.js`, `ratesOf`: decision 1; the file's header and the comments of both ways.
- [x] 1.3 `docs/playback-start-forecast.md`, "The processor serves an interval in one of two ways": for each track, by what
      its reading covers. `openspec/changes/forecast-shared-resources/specs/playback-start-forecast/spec.md`, requirement "An
      effective rate is used only in its own scope" and the scenarios that give 1.64 s: the same rule, 2 s.
- [ ] 1.4 `services/viewer/playback-readiness.js`, `tailRunsOf`: decision 3, and its comment; a commit of its own.
- [ ] 1.5 A changeset for each commit; this change archived in the one that completes it.
- [ ] 1.6 Host check, AC-16 (skill `ha-field-check`).

## Test plan

Scope: the speed of a track in an interval, and the cut of the rest of the film into runs. Risk: a start that stops later
(a speed taken too high) weighs more than a late start.

Level: the real `scheduleResources` and `predictPlaybackReadiness` over plain values, no double, no torrent. Command:
`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<file>`.

| File | Case | Expected |
|---|---|---|
| `resource-schedule.test.js` | Run 1 at T+34.1: both read in {sound x3, picture}, 8388.635 s each | picture ends at 6453 s (today 15555 s) |
| | Run 2 at T+33.6: picture in {sound x2, picture}, sound in {sound, picture} | 7210 s (today 24174 s) |
| | 2.125.0 at T+30.8: picture read alone | priced until the sound ends at 473 s, then 1.58x: 5544 s |
| | Picture 0.8x in {sound, picture}, price 2x alone, 100 s; sound 10 s at 10x | 125 s (today 50.6 s) |
| | Another encoder in the background, not in the readings' set | 2.5 s, as today |
| | Read beside film X: X gone; film Y in its place | 1.333 s at 1.5x; 2 s at the price |
| | Picture with a reading of another rendition only | priced, 1.18 s; the sound, covered, at its 4x |
| | Sets that differ only in the count of sound runs, both ways | {2 sound} covers {1}, {1} does not cover {2} |
| | Every track covered, no cost, penalty or capacity known | no term named |
| | One track covered, the other without a cost | that track's cost is named |
| `forecast-resources.test.js` | The piece that holds the start, one track measured and one priced | each piece states its own track's model |
| `forecast-tail.test.js` | The film of fact 5 with 348, 4 and 0 pieces mapped | 0 s each (today 0, 234 and 0 s) |
| | The same, runs of the part-mapped film | no run over the stretch bound; the same bytes copied in all |

Inputs of the scheduler cases without their own: 2 s of work each, costs 0.5 and 0.125, penalty 1.25 for any number of others,
share 1; the readings 1.5x, the other rendition's 3x and the sound's 4x. The encoder in the background costs 0.375, film Y 0.3.

Inputs of the three starts: design, "Facts", and the answers in the logs (share 0.3942, 0.3686, 0.482; penalty 1.96, 2.69,
2.03; picture's price 0.367, 0.367, 0.288; sound's price 0.00594, 0.02788, 0.01; speeds 1.30 and 3.23, 1.1635 and 10.195,
1.58 and 17.73). The sound's price 0.01 of 2.125.0 is not in its log: it is chosen.

Tests whose expectation changes with the rule, for the test writer: in `resource-schedule.test.js` "a rate measured with both
running is used unchanged while both run, then costs take over" (1.64 s becomes 2 s), "the seconds of the schedule are summed
by the model" and "the schedule says when each chain's encoder was first served"; their counterparts in
`forecast-resources.test.js`. In `completion-support.test.js` and `playback-readiness.test.js` the cases where a price begins as
the sound ends: there it now begins as the sound starts, beside a picture read alone (spec `playback-readiness`). Each keeps a
case where the price does take over.

Exit: the cases pass, each new one failed before for its own reason, and the mutations "equal instead of contained", "set
instead of multiset", "price when greater" and "0 bytes for a piece without a map" are caught.

Gaps: the time of a start as a whole is checked on the host only (AC-16).
