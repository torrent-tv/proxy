# Design: partly planned bytes

"Range" is one entry of a piece's `sourceInputs[].ranges`; "piece" is a piece of the film, "torrent piece" one of the
torrent. The numbers of sections 1 to 5 were computed on 25 December 2026 with the pure forecast of e186f958 and
scratch copies of it with each rule; those of section 8 with the code of 946a54ff and a scratch copy of round 2,
those of section 9 with the code of 4e4e93a2 and a scratch copy of the final rule. No torrent was started.

## 1. The cause

`predictPlaybackContinuity` finds, for each range of a piece of the near window, the bytes neither held nor planned
(`missing`). With none missing it takes `latestArrival` of the range. With some missing it prices them at the measured
rate, and never reads `latestArrival`: the planned part's time is lost.

It came with d64b4316 (torrent-tv/meta#160). Before it, any missing byte was a refusal (`download-schedule-unavailable`),
so reading the plan only for a wholly covered range lost nothing. That commit replaced the refusal with an estimate and
left the read where it was. No document, specification or test states the result; the comment beside it says "Explicit
piece arrivals remain authoritative", and `scheduleTailSourceRanges` does read the plan for a tail piece with missing bytes.

The scene of the specification: 4 bytes held, 2 planned at 10 s, 2 without a plan, which take 0.5 s.

| Input | `delaySeconds` on e186f958 | with this change |
|---|---|---|
| one range of the 4 bytes | 1 | 9 |
| the same, the page holding 4 s | 0, `ready` true | 9, `ready` false |
| the same bytes as two ranges of 2 | 9.5 | 9 |
| all 4 bytes planned at 10 s | 9 | 9 |

## 2. The rule

A piece cannot be made before its last byte is here. The time of a plan holds back no other bytes, but its bytes take
their share of the torrent's capacity:

    piece's source arrival = max(latest plan of the bytes it reads, end of its downloads)
    a download starts at     service.finish, and service.finish becomes its end
    service.finish begins at the end of the planned pieces' missing bytes at the measured rate (section 9)

The bytes with no plan are one queue per download service. The time of a plan of any range, whole or partial, does not
enter that queue. It is kept apart and applied to its piece once, after the piece's last range. The tail follows the same rule
for its torrent pieces. An arrival that an earlier piece's download gives a range is not a plan: it is at most
`service.finish`, and the piece waits for it as for its own download.

One answer without a plan changes too: a piece that reads two torrents. The download from the second no longer waits for
the end of the download from the first, which is another service with a rate of its own. Of 2,000 generated inputs with
no plan and one torrent to a piece none changed; of 995 whose pieces read two, 631 did (`delaySeconds` shorter in 359, longer
in 100). The proxy makes no such input: `ViewerRequests` gives every source of one output the output's own torrent as
`serviceKey`.

## 3. Why downloads are priced beside a plan and not after it

A planned time is the bytes queued on one peer's connection divided by that connection's speed (`FutureDownload.js`).
WebTorrent 2.8.5 queues `2 + ceil(speed x 1 s / 16384)` blocks on a connection (`lib/torrent.js`,
`getBlockPipelineLength`): about one second for a fast peer, many for a slow one. The peers deliver in parallel, and
the measured rate is of all of them together. Waiting for the plan before the rest starts makes the whole torrent wait
for one slow peer, and counts twice the queue time the planned blocks share with blocks of the rest.

Film of pieces of 3,730,868 bytes and 4 s, torrent pieces of 1 MiB, 3,730,867 bytes per second (a rate of the field log
of 25 December 2026), reserve 4 s. `delaySeconds`:

| Planned | e186f958 | beside (this change) | after the plan | planned bytes charged first |
|---|---|---|---|---|
| torrent pieces 0 and 1 at 1.0 s | 1.958 | 2.018 | 2.958 | 2.521 |
| torrent piece 0 at 2.0 s | 2.239 | 3.018 | 4.239 | 3.018 |
| torrent piece 0 at 13.245 s | 2.239 | 14.263 | 15.484 | 14.263 |

13.245 s is the largest planned arrival that held a start in the saved field logs.

2,000 generated films with plans of at most 1.05 s, against a reference that brings whole torrent pieces in media order
at the measured rate, planned bytes included, and none before its planned time. Error of the source arrival that holds
the start, over 1,887 of them:

| Rule | least | median | most |
|---|---|---|---|
| e186f958 | -1.908 s | -0.139 s | 0 |
| beside | -1.908 s | 0 | 0 |
| after the plan | -1.908 s | 0 | +0.481 s |
| planned bytes charged first | -1.908 s | 0 | 0 |

The reference is a model, not a measured download.

## 4. What it does to the names

- `sourcePlanned` of a piece is true when its latest plan is not earlier than its source arrival. It becomes true for a
  piece the plan of such a range holds, and `holdingBy` says "by the torrent's queues" in the log.
- `planned-arrival` is named with the pieces that read the planned bytes, when the schedule first asks for them
  (`completion-services-by-decision`, section 2.2). The inheritance of that change is wrong now and goes. Its reason was
  "downloads queue behind each other, so an earlier plan moves the later transfers". With the rule of section 2
  `service.finish` is a function of the sizes and the rate alone, so a later piece's arrival has no plan in it but its own.
  `waitedPlans` and the sentence of the requirement about earlier pieces go; `job.plans` is the services of the piece's
  own plans.
- The proof of that change (its section 2.3) needs only that a plan nobody asked for before the link's last choice `D`
  changes nothing up to `D`. An arrival that contains the plan is that of a piece reading its bytes, and the question for
  that piece is the one noted. So the proof holds with own plans alone.
- A service works from the snapshot on: first on the missing bytes of planned pieces, then on the downloads. A change of its
  rate moves every moment of that queue, so a priced download of a near piece is named whenever `D` is later than 0, and
  `downloadStarts` is a set.
- Checked by the perturbation of the seeded test, extended: 1,970 inputs, of them 1,935 with a plan, 369 with a range
  of both parts, 528 where a piece reads two sources, some of these sharing a service. Every service not named was made
  1e-4 to 1e4 times as fast: 0 of 98,536 changes moved the completion, 9,264 of them a change of a plan. The control, the
  queue of 946a54ff without the inheritance, moved 13.
- On 2,000 generated inputs, against 946a54ff: a plan is no longer named in 101, a download is newly named in 21.
- The answer can also become earlier. Two tracks share the processor: when the soundtrack's bytes come later than was
  forecast, the picture is encoded alone for longer. The scene "A piece waits for planned bytes and for bytes with no plan"
  completes at 6 s on e186f958, and at 4.1 s (planned at 10 s) and 5.1 s (planned at 1 s) with this change.

## 5. Alternatives

1. The rest after the plan: section 3. In the scene with a reserve of 4 s and a plan at 0.25 s it gives 2.75 s, not 2.5 s.
2. The planned bytes charged to the download queue before the rest: the nearest to one queue, and the rule since round 3.
   Round 2 rejected it because the input did not say how much of a planned piece is already received. The torrent thread
   knows, and now states it (section 9). Whole pieces, which need no new field, are up to 8.6 s late there.
3. The rule for partly planned ranges only, a wholly planned one still delaying what comes after it: two rules for one
   cause, and the inheritance kept for the second.
4. No change: a start can be stated while bytes it needs are planned 10 s away.

## 6. The log

`partlyPlanned` of the forecast's result, beside `resourceAllocation`, when `intervals` is above 0:

- `intervals`: a count. Ranges of near pieces with both parts, once per piece and range. The bytes with no plan get an
  estimated arrival with the first piece, in media order, that reads them; a later piece that reads the same bytes, of
  either track, finds a time for all of them, waits for the latest, and is not counted.
- `largestMoveSeconds`: seconds, not rounded. The most, over pieces with such a range, of the piece's latest plan less the
  arrival of everything it reads that has no plan; 0 when no plan comes last. A plan of a wholly planned range of the
  same piece counts too.

`ViewerRequests` writes the forecast whole into the `playback readiness` line, so the line gets it with no code there, and
no line is added. The page has no use for it: it is deleted from the answer beside `holdingRun` and `holdingTail`. The
line is written when its reason or evidence changes, not for every request, so the count is of the lines written.
Before this change the logs cannot show such a range: they carry counts of torrent pieces, not addresses.

## 7. What stays

- With peers of unequal speed a start can be stated early (section 9). The measured rate says nothing of which peer a
  block not yet asked for will go to.
- The part of the requirement of `completion-services-by-decision` on when a plan is asked for is unchanged.

## 8. Round 2: what a plan is, and where it is applied

Two faults found in the review of torrent-tv/proxy#170.

**Held bytes were read as planned.** `ViewerRequests` takes `now`, then awaits the source's statistics. `downloadForecastOf`
(`services/torrent/download/registry.js`) states a held piece as available at its own clock, which is then later than
`now`, and the forecast took every time later than `now` for a plan. A held piece is not a plan. The owner of "held" is
the residence in the same statistics, so the forecast reads a stated time only for bytes the residence does not hold.

- The registry's stamp stays. "Available now" is true when it is said, and a test pins it. Comparing it with a clock
  read earlier is what was wrong, and any margin in milliseconds would be a chosen number.
- The reading also covers a piece that came between the two: the arrival times are taken once per torrent, with the
  first file's statistics, and the residence with each file's own, later.
- Other readers of the time: `arrivalOfRanges` (the subtitle) already leaves out held bytes first; `forecastMarks` reads
  only whether there is a time; `plannedPieces` of the readiness line counts every piece the thread listed, held ones
  too, and is no count of plans.
- The fault is older than this change for the names: `planned-arrival` was named for such a piece on e186f958 also. For
  both a partly and a wholly held range the same reading corrects it, in the near window and the tail.
- Not covered: a piece evicted between the first file's statistics and a later file's would be read as planned
  a few milliseconds ahead. The next request reads it as missing.

| Scene of the specification, bytes 0 to 6 held | 946a54ff | round 2 |
|---|---|---|
| bytes 4 to 6 stated 3 ms ahead | 1 s, `partlyPlanned` 1 and 0 | 1 s, no field |
| bytes 4 to 6 stated 10 s ahead | 9 s | 1 s |

Cost, with 6,642 stated pieces (as many as one line of the saved logs lists), all later than `now`, and 3,500 held
ranges: the median of 60 forecasts goes from 1.73 ms to 1.98 ms on the development Mac.

**A plan moved the queue.** The arrival of the piece was raised inside the loop over its ranges, and the next range with
missing bytes started from that arrival; `service.finish` then carried the plan to every later piece. For a wholly planned
range e186f958 did the same, and the accepted requirement stated it. By section 3 both are the same fault.

| Scene | 946a54ff | round 2 |
|---|---|---|
| ranges 4 to 8 (4 to 6 planned at 10 s) and 8 to 10 | 9.5 s, arrival 10.5 s | 9 s, arrival 10 s |
| ranges 4 to 6 (planned at 10 s) and 6 to 8 | 9.5 s, arrival 10.5 s | 9 s, arrival 10 s |
| the first, and #2 reads 10 to 14 (10 to 12 planned at 20 s) | move 9.5 s | move 18.5 s: the rest of #2 comes at 1.5 s, not 11 s |
| the second at 0.5 bytes per second, #2 with no source map | 14.333 s | 9 s |
| a tail piece of two torrent pieces, the first planned at 20 s | 8.5 s, arrival 20.5 s | 8 s, arrival 20 s |
| "A download does not queue behind a plan", planned at 10 s and at 0.5 s | completion 4.1 s and 5.4 s | 5.9 s and 5.9 s |
| the review's film at 1.1 MB/s, planned at 13.245 s, two ranges a piece | 12.94 s | 9.44 s, as with one range |

**Parity.** 6,000 random inputs, plans over held bytes left out, first with one range per input of a piece, then with each
range cut in two. `delaySeconds` of round 2 against the other code:

| Against | Ranges | Shorter | Longer | Other fields only | Equal | Refused |
|---|---|---|---|---|---|---|
| 946a54ff | one | 11, median 3.04 s, most 8.95 s | 0 | 382 | 5,607 | 0 |
| 946a54ff | two | 105, median 2.60 s | 20, median 0.62 s | 533 | 5,342 | 0 |
| 29a126e7 (`main`) | one | 37, median 3.32 s | 91, median 4.03 s | 469 | 5,402 | 1 |
| 29a126e7 (`main`) | two | 48, median 3.04 s | 72, median 3.03 s | 527 | 5,352 | 1 |

The largest differences left out of the table are of films the generator gives rates of a few bytes per second (up to
100,150 s). A delay gets longer against 946a54ff because an earlier piece takes the shared processor or link first.

**Can a delay be too early?** Not against bytes that wait for a plan: a piece's arrival is a maximum that contains every
plan of the bytes it reads, so none can be before one of them (0 of 442 plans read by a first required piece of these
inputs). Against bytes with no plan round 2 was early by what the planned bytes take of the capacity: section 9.

**A refusal that is not a fault.** One generated input of the review is answered by e186f958 and refused with this change,
`processor-allocation-unavailable`, term `penalty`. The later arrival makes more than four jobs run at once, and the
generator gives penalties only for 0 to 3 others. With penalties for more others it is answered: 63.42 s, against 44.91 s
before. `ViewerRequests` gives one for every running encoder and one more job per track, which by reading is as many as
the schedule can run at once, so the refusal needs an input the proxy does not make.

## 9. Round 3: the planned bytes take capacity

The second review of torrent-tv/proxy#170 found that round 2 starts the bytes with no plan at the snapshot at the whole
measured rate, while the same peers first deliver the planned bytes at that same rate. On `main` the start after the plan
hid this when a piece reads several ranges, which is the normal case.

**The fact and its owner.** `FutureDownload` decides which pieces have a plan and walks their missing blocks, so it counts
those bytes there, per piece, once per block. `downloadForecastOf` (`registry.js`) decides at each answer which plans still
stand, so it sums them there into `plannedBytes`, beside `measuredAt`. The worker sends the number in `downloadForecast`;
`ViewerRequests` cuts the ranges to a file and passes the number on uncut; the forecast reads it. Nobody else computes it.

- One number for the torrent, not a field of each range. The queue needs only the sum, and the ranges of other files are
  cut away before the forecast. `register.windows()` holds the demand of every viewer and file of the torrent, so the sum
  does too.
- Not counted: blocks asked for of pieces that also miss blocks nobody was asked for. Such a piece has no plan and the
  forecast charges it itself when the film needs it. Counting them ("all asked bytes" below) charges them twice.
- Not counted either: a piece whose plan passed without it. It is unknown now, and the forecast charges it. The registry
  begins a new count in the same call. So a peer that stops costs at most its planned bytes at the measured rate, once.
- Counted: a piece that arrived after `measuredAt`. The count and `measuredAt` belong together: the queue ends at
  `measuredAt` + bytes / rate, whatever has arrived since. A count made 1 s ago thus ends 1 s sooner from `now`.
- A missing or malformed value (no arrival forecast yet, an invalid capture) comes with no ranges: nothing is known to be
  planned, and the queue begins at the snapshot, as before.

**The forecast.** Where a service is made, `service.finish` begins at the larger of 0 and
`(measuredAt - now) / 1000 + rate.finish(plannedBytes, 0)`. Sources of one torrent carry one value, so the largest is
taken, not the sum. The near window and the tail use the same `service.finish`, so the bytes are charged once for both.
A planned piece waits for its plan only: its bytes are ahead of the queue, not in it. A stopped service has no rate and
begins at 0; it refuses missing bytes as before.

**The names.** The time of a plan still moves no queue; the number of planned bytes does, but it is no service: it is
work of `download`, which is named. Perturbation as in section 4, each input given a random `plannedBytes` up to 0.5 s
old: 1,977 inputs, 1,866 with planned bytes, 510 where a piece reads two sources; 0 of 92,216 changes moved the
completion, 6,304 of them a change of a plan. `partlyPlanned` keeps its meaning; a move gets smaller by the time the
planned bytes take (9 s, not 9.5 s, in the scene of section 1).

**Numbers.** The reviewer's swarm model (`swarm4.mjs`; peers with WebTorrent's queues, blocks in file order, film pieces of 4 s,
reserve 4 s), run again with seeds of its own. Error: `delaySeconds` less that of the same schedule with the real
arrivals. "Early" and "late": by more than 0.5 s. A model, not a measured download.

| Peers, ranges per piece, films | Rule | Mean error size | Early | Late |
|---|---|---|---|---|
| equal, 8 or 60, 295 | `main` | 0.10 s | 3 % | 0 |
| | round 2 | 0.40 s | 40 % | 0 |
| | missing bytes of planned pieces (chosen) | 0.11 s | 0.3 % | 0 |
| | all asked bytes | 0.13 s | 0 | 7 % |
| | planned pieces whole | 0.27 s | 0 | 16 % |
| equal, 1, 154 | `main` | 0.40 s | 42 % | 0 |
| | round 2 | 0.40 s | 42 % | 0 |
| | missing bytes of planned pieces | 0.11 s | 0.6 % | 0 |
| unequal, 8 or 60, 565 | `main` | 0.17 s | 3 % | 5 % |
| | round 2 | 0.60 s | 45 % | 1 % |
| | missing bytes of planned pieces | 0.32 s | 19 % | 1 % |
| | all asked bytes | 0.27 s | 13 % | 4 % |
| | planned pieces whole | 0.31 s | 1 % | 18 % |
| unequal, 1, 318 | `main` | 0.56 s | 38 % | 2 % |
| | round 2 | 0.53 s | 37 % | 2 % |
| | missing bytes of planned pieces | 0.29 s | 16 % | 2 % |

Planned pieces whole is the simplest rule, with no new field, and is late by up to 8.6 s with large torrent pieces.

**The error that stays.** With unequal peers (speeds spread over a factor of 20) the start is early, by 7.4 s at the most here;
with several ranges this happens more often than on `main` (19 % against 3 %). A block not yet asked for can go to a slow
peer and hold its piece, and the mean rate does not show it. Adding the known part, the latest asked block of a piece that is
only partly asked for, as a lower bound changed nothing that matters (early 17.4 % against 17.7 % of 282 films). `main` is
less often early because it waits for the whole plan of the slow peer first, which is late when that peer is very slow
(section 3).
