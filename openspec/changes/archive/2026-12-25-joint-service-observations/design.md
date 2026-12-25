# Design: joint-service-observations

Issue: torrent-tv/meta#263. Line numbers are of proxy `origin/main` 5f226b13.

## 1. Facts

### 1.1 The services the schedule uses and what is kept of each

| Service (model atom) | Resource | Owner of the observations | Unit | Scope | Single samples kept | Clock of the sample |
|---|---|---|---|---|---|---|
| Encoding or copying a piece (F2), effective rate | processor R3 | `SpeedReadings`, one list per output (`services/encode/SpeedReadings.js`) | film seconds per second of the run's own work, with both quantities | the output (its key names operation, codec, height, format) and the running set `scopeOutputs` (`EncodeRuns.js:1371`) | yes, over the look-ahead (`LOOKAHEAD_PAUSE_SECONDS`, 120 s, `EncodeRuns.js:188`) | proxy, wall and `performance`, with start and end (`EncodeRun.js:827`) |
| The same, intrinsic price | processor R3 | `EncodeCost.loadOfOutput` (`quality/EncodeCost.js:543`) | machine seconds per film second | output, measured alone | no: the last value taken alone, or a median (`:583`, `:1061`) | none |
| Machine share and penalties | processor R3 | `ProcessorBudget` | share; factor | host, count of jobs | no: the latest value | none |
| Piece download (W8) | torrent R1 | `ViewerPlaybackState`, two `RateTrend`s per torrent (`sourceRateReadings`) | bytes per second | torrent | yes, over the look-ahead | proxy wall time of the reading |
| Planned piece arrivals (W10) | torrent R1 | torrent worker, `downloadForecastOf` | arrival time of a piece | torrent | no: a plan, not an observation | proxy |
| Transfer to the page (P12) | link R5 | the page; the proxy's history is `measurement.link`, a `RateTrend` | bits per second | viewer | yes, over the look-ahead, the newest transfer of each report read | page, start and end (`Viewer.js:746`) |
| Page processing (B8, B12) | page R6 | the page, sent whole in each report | seconds per byte | output track | yes, the page's last 30 s (`SAMPLE_WINDOW_MS`, server `fragment-service.js:5`) | page, ages before the report |
| Input copy (P8) | copy service R7 | `EncodeInputs.#copyRates` (`EncodeInputs.js:277`, `:998`) | bytes per millisecond | the proxy | values only, no time | none |
| Run opening (F1, F2 start) | encoder run R4 | `RunCosts`, asked through `openSecondsOf` | seconds | output | one learned value | none |
| Memory of inputs | R4 | `EncodeInputs.memoryOf` | bytes | proxy | a ledger: a constraint, no service | none |

The encoder of a proxy is chosen once, at calibration
(`measure-host.js:143`, `:246`), and speed readings are not stored across
restarts, so the readings of one output are of one hardware and one
configuration.

No sample of any row names a window it shares with another row. The page's and
the proxy's clocks are of two machines.

### 1.2 What the forecast charges

1. An encoder's effective rate is used only while exactly the set of encoders
   it was measured beside runs; when a track's work ends, the set changes and
   the intrinsic price is used (`resource-schedule.js`, `ratesOf`).
2. In saved field logs of 2026-12-19 to 2026-12-25, 955 readiness lines state a
   resource allocation. One of them is served by effective rates alone; 954
   use the intrinsic price for some interval or no processor at all. A
   whole-film time such as `delaySeconds` therefore nearly always rests on a
   price nobody observes together with the other services.
3. In the same logs one forecast took 106 ms at the median, 321 ms at the 90th
   percentile and 1134 ms at most (2104 runs that took at least 1 ms), on the
   proxy's event loop.
4. The page reports every 1.5 s (`REPORT_INTERVAL_MS`, server
   `public/domain/net-report.js:31`) and on events.

## 2. The completion event

The support is of `firstRequiredSegmentsSeconds`: the moment when the first
fragment after the viewer's position is in the page and processed on every
required track, in seconds from the forecast's snapshot. Named
`first-required-fragments-processed`.

It excludes, and does not price: the opening work `startupWork` reports; the
rest of the film (`delaySeconds`, the start gate); the creation of buffers and
the init append; subtitles; the page's next look at the gate; the play request
and the first advancing frame. It also states nothing of the uncertainty of the
amount of work (the size of a piece not made yet is an estimate).

Why not `delaySeconds`: fact 1.2.2. It stays the start gate, a single value
conditional on the measured services continuing.

## 3. Which services the completion rests on

The schedule is made event by event and never looks ahead. The page processes
one fragment at a time, in the order of its queue: the order in which
`scheduleLink` learns that transfers are in the page, which is the link's
service order, a transfer that waits for an init taking its place when the init
is there. The first required fragment that is last in that queue completes at
`T`. Call it `L`. The page processes `L` after everything ahead of it in the
queue, and a transfer ahead of `L` can enter the page later than `L`: when `L`
has no bits left to send and an earlier released transfer is still on the link.
Call `E` the latest moment at which `L` or a transfer ahead of it enters the page
(its delivery, or the later completion of what it waits for); one whose
processing is unmeasured counts too. When the processing of everything ahead of
`L` is measured, `T` is at or after `E`, and after `E` only the page works towards
it. An unmeasured fragment ahead is charged nothing, so `E` can then be later
than `T`; the answer is unsupported by that fragment anyway. Therefore:

1. A transfer behind `L` in the queue cannot change `T`, whether its
   processing is measured or not.
2. What the link, the encoders, the copies and the torrent begin at or after
   `E` cannot change `T`, also where `T` is later than `E`.

`predictPlaybackContinuity` returns the services that remain as
`firstRequiredServices`, a list of `{ service, resource, track?, source?, term?, reason? }`
without repeats:

| Entry | When it is in the list |
|---|---|
| `delivery`, resource `link` | a transfer with bits to send starts before `E` |
| `page-processing`, resource `page`, `track` | a transfer the page processes for the track, of the near window or of the tail, is `L` or is ahead of `L` in the page's queue |
| `encoding`, resource `processor`, `track` | an interval that begins before `E` serves the track at its effective rate |
| `encoding`, resource `processor`, `track`, `term: "intrinsic-cost"` | an interval that begins before `E` serves it by the intrinsic price |
| `download`, resource `torrent`, `source` (the service key) | a transfer priced from the measured download rate for a near piece starts before `E` |
| `planned-arrival`, resource `torrent`, `source` | a near piece waits for a planned arrival that falls after 0 and before `E` |
| `run-open`, resource `encoder-run`, `track` | a chain comes before `E` to an opening longer than 0; a live run's remainder counts also when it ended while the chain waited for the piece's bytes |
| `input-copy`, resource `copy` | a copy is under way before `E`, a live run's or prepared stretch's remainder included |

Equal times. A service that begins at `E` is not in the list. Two transfers
that enter the page at the same moment have an order in the queue, the one
`scheduleLink` gives them; that order decides, not the moment: with both
fragments fully received at the snapshot, the one whose request the page
released first is ahead. When the last two first required fragments complete at
the same `T`, `L` is the later one in the queue.

`T = 0` gives an empty list. A `T` that never comes rests on everything the
schedule put to work. When a required track's processing is unmeasured,
`T` is null and the list is one `page-processing` entry per such track with the
reason `browser-processing-unmeasured`. Another track whose processing is
unmeasured and of which a transfer, the tail's too, is ahead of `L` is listed
with the same reason: the schedule charges it nothing, which is unknown and not
zero.

Checked 2026-12-25 on a copy of the forecast with random inputs (two tracks of
12 to 400 pieces, the three input paths, live, prepared and new runs, planned
arrivals): in 4,020 with a positive `T` the measured input of every service not
in the list was made slower and faster, 29,420 runs, and `T` stayed in all of
them. Those inputs had no partly received request and no stream being parsed;
the review of the pull request added both, and with `E` at the entry of `L`
alone 120 of 558 changes of an unnamed link moved `T`, and none with `E` as
above. Before the masked opening was counted, 15 of 2,144 such changes of an
opening moved `T`.

`scheduleResources` returns when each kind of service first began
(`firstServed`): per chain the first effective and the first intrinsic interval
and the first `delay` stage longer than 0, and the first copy. It is noted in
the loop that already walks the active stages; a live run's remaining opening
is noted when its chain comes to it, because one that is already over is never
active. No rate and no order changes. `scheduleLink` says of each transfer when it entered the page
(`enteredPageAt`) and its place in the page's queue (`pageOrder`).

## 4. The joint window

### 4.1 The cut

A page report is made at one moment of the page's clock
(`bufferCapture.completedAt`) and received at one moment of the proxy's. No
event before it was sent can depend on an event after it was received: the
report is a consistent cut of the two histories (Mattern's and Chandy-Lamport's
term), found without comparing the clocks. What finished on the page before the
sending and what finished on the proxy before the receipt lie on one side of
the cut.

1. `Viewer.report` keeps when the capture it uses was received:
   `netReport.bufferCaptureReceivedAt`, set and preserved exactly where
   `bufferCapture` is.
2. `ViewerPlaybackState.noteReport(state, { clockEpoch, sentAt, receivedAt })`
   appends a cut to the measurement state of the viewer and output, beside the
   link readings, when `sentAt` is later than the last cut's. A cut received
   longer ago than the look-ahead, by `receivedAt`, is let go, the boundary of
   an interval included: by the proxy's clock, because the page chooses what its
   own says. A cut of another page clock epoch empties the list first.
3. `#playbackReadinessFor` notes the cut of a valid `bufferCapture` where it
   adds the link reading. A report that no forecast read is no cut; the two
   intervals around it are then one.

The limit of the proof: a proxy event during the report's transit falls on the
earlier side of the cut although the page had already sent. Each observation is
still used once.

### 4.2 The window

An observation lies in the interval `(from, to]` in which it finished:
encoder and download readings by `at` against `receivedAt`; a link reading by
`capture.completedAt`, and a fragment by
`fragmentService.snapshotAt - eventAgesMs.bufferingEnd`, against `sentAt`.

A joint window is the shortest run of consecutive intervals in which every
service of the list finished at least one matching observation. Windows are
taken from the newest cut backwards and share no interval, so no observation
is in two of them. No length is chosen: the slowest-observed service sets it.
The number of windows is at most the number of fragments the page kept for its
least-observed track, because every non-zero completion ends with page
processing, and the page keeps 30 s.

Matching means: an encoder reading of the track's current scope
(`readingScope`, already chosen by `trackRateReadings`); a link reading of the
current page clock epoch; a fragment `browserProcessingOf` would use. A
fragment loaded twice stays unused when only one of its loads is in the
window: repeated identities are left out before the window is cut.

### 4.3 What the owners keep

Nothing is copied into a second store. `RateTrend.readings()` returns the
readings it holds; `trackRateReadings` returns the readings it summarized
(`readings`); the page's samples are in the forecast's input. The new fact is
the list of cuts, owned by `ViewerPlaybackState`.

## 5. A scenario

For a window the forecast's own input is taken with these fields replaced and
nothing else:

| Field | Value |
|---|---|
| `tracks[].readings` | `rateSummaryOf` of the track's readings in the window |
| `sources[].downloadRateReadings`, `tailRateReadings` | `sourceService` of the two summaries of the torrent's readings in the window |
| `linkReadings` | `rateSummaryOf` of the link readings in the window |
| `tracks[].fragmentService.media.samples` | the track's samples in the window, none when it has none there |

An encoder, download or link rate with no reading in the window keeps the
input's value; item 3 below refuses the answer if the scenario rests on it. A
track's page samples are never kept: the page's rate is one over every track, so
a sample of another time would change the rate of the tracks that are in the
window. The scenario's input also says where to stop,
`stopAfter: "first-required-fragments"` (5.1). Then the same `predict`
runs. There is no second formula: the rates are read by the same summary rules
and the same schedule places the work.

1. Each window is one scenario of probability `1 / number of windows`: the
   empirical distribution of disjoint observations. Nothing recorded makes one
   likelier. Rates of different windows are never combined.
2. The scenario's completion is its `firstRequiredSegmentsSeconds`.
3. If a scenario rests on a service with no observation in its window, or gives
   no finite completion, the whole answer is unsupported and names that
   service (or the term the forecast named) with the window. Leaving the
   scenario out would remove its outcome from the distribution.

### 5.1 Where a scenario stops

With `stopAfter: "first-required-fragments"` the forecast returns as soon as
the link and the page's queue are scheduled and `T` and
`firstRequiredServices` are read from them. No schedule is cut short:

| Pass, in order | In a scenario | Why |
|---|---|---|
| Placing the pieces, the page's demand, the near window's arrivals | whole | every later pass reads them |
| The tail's work and runs (`tailPlanOf`), `scheduleProduction`, `scheduleResources` | whole | a track that has made its near window starts its tail, perhaps before `T`: without it that encoder would end early, change the running set, the shares and the memory, and with them `T` |
| The page's requests, `tailMergeOf`, `scheduleLink` with the page's queue | whole | the tail up to the forward limit is on the same link and in the same queue, perhaps before `T` |
| `T` and the services | whole | the answer |
| The constraints of the near window, `scheduleTail` with the tail's source ranges, the stock and its room, `holdingBy`, `preparedUntilSeconds` | not run | they only read the schedules above; nothing they write is read by `T` |

So `T` and the services are equal to the whole forecast's by construction, not
by a bound on what may be cut. The whole forecast reads them at the same place
and goes on.

Two differences follow. A scenario has no `delaySeconds`, `ready` or tail: its
answer is `{ reason, firstRequiredSegmentsSeconds, firstRequiredServices }`,
`reason` null with a completion, a required track's processing reason when that
leaves the completion unknown, and `service-not-advancing` when it never
comes. And what only the passes not run can refuse (the stock does not fit the
room, the tail's source gives nothing) no longer refuses a scenario: the first
required fragments complete whether or not the rest of the film can be served.
A refusal of the passes that run is the forecast's own, as before.

The fragment the held test names is looked for in the near window first and
then in the tail piece by piece, each placed when it is looked at. Before, every
tail piece was placed in exact time on every run, the forecast's own too, for a
search that nearly always ends in the near window.

## 6. The answer

`completionSupportOf` returns:

```text
{ event: "first-required-fragments-processed",
  pointSeconds, immediateProbability, supportCount,     // completionPointUnderRelativeLoss
  uncertainty: { leastSeconds, mostSeconds, expectedRelativeError } | null,
  support: [{ window: { clockEpoch, sentFrom, sentTo } | null, completionSeconds, probability }],
  unsupported: [] }
```

1. `leastSeconds` and `mostSeconds` are the ends of the support.
   `expectedRelativeError` is the loss the point minimizes,
   `sum(p * |point - T| / T)`. It is null where there is no point, where the
   point is 0 (relative error is undefined there) and where the support has one
   entry (one observation shows no spread). Nothing outside the support enters.
2. An empty service list with a completion of 0 is one entry with a null
   window, completion 0, probability 1: the fragments are held whatever the
   services do. A forecast that answers `client-buffer-covers-end` returns
   before it names services and has the same support: the whole film is held.
3. Unsupported: `pointSeconds`, `immediateProbability` and `uncertainty` null,
   `supportCount` 0, `support` empty, and `unsupported` lists every service
   that has no support, and only those, with its reason:

| Reason | Meaning |
|---|---|
| `no-matching-sample` | the owner holds no observation of the service in its unit and scope; always so for `intrinsic-cost`, `run-open`, `input-copy` and `planned-arrival` |
| `no-shared-window` | it holds some, none between the kept cuts |
| `browser-processing-unmeasured` | the existing reason of a track without a usable fragment |
| the forecast's own `reason` | the forecast has no answer; the entry carries what it named (`unavailableRun`, `unavailableResource`, `unavailableSource` or `unavailableDemand`) |

   An entry found by a scenario also has its `window`.

When the point run already names an unsupported service, no scenario runs.

## 7. Where it runs and what it costs

The request does not wait for the support, and nothing of the support is in the
answer. After a fresh `predict` the request ends the forecast's run and
determines its answer as without the support. As its last step it starts the
support, which copies the observations before its first wait. When no scenario
runs, the support is made and its line written before the request returns, so
the line can be written before the answer leaves. A kept result asks for none.

The support does delay other work: its scenarios run on the main event loop,
which also hands the media to the data channel. That is the cost of the line,
and it is kept small, not zero:

1. A scenario stops after the first required fragments (5.1).
2. Each scenario runs in a turn of the event loop of its own (`setImmediate` of
   `node:timers/promises`, handed in), so the longest hold is one scenario,
   which is shorter than the forecast.
3. Scenarios run only for a support whose windows are at least twice as many as
   those of the last support begun for the action; the first of an action
   always runs. The number of windows is known before the first scenario
   (`due`, asked once). A support whose scenarios were due counts as begun
   however it ends: refused by a scenario, failed, or ended unsaid, also before
   its first scenario. One that needs no scenario does not count. The count is
   kept beside the cuts, in the measurement state of the viewer and output. The
   supports of an action on one output thus run fewer than twice the scenarios
   of the largest one, however long the wait and however often the page
   reports.
4. One support at a time is made for the measurement state of a viewer and
   output. A fresh forecast that finds one being made starts none.
5. After each turn, and once the last scenario has run, it is asked again
   whether the action is the current one, the viewer still watches what the
   forecast was made of and every output is still held. When not, the support
   ends with no line.
6. An error in it is caught and said in the log; it reaches neither the answer
   nor the process.

No scenario runs when the forecast itself names an unsupported service or the
fragments are held.

Measured 2026-12-25 on the owner's Mac (Node 24.23.0), a synthetic film of two
tracks with 2,000 pieces of 4 s each, the viewer at 2,000 s, medians of 40 runs:

| Film | Forecast before | Forecast with the tail looked at piece by piece | Scenario |
|---|---|---|---|
| 8 GB, live runs to the end, copied original | 19.0 ms | 11.6 ms | 3.7 ms |
| 40 GB, the same | 34.6 ms | 25.2 ms | 3.0 ms |
| 40 GB, packets | 32.8 ms | 26.4 ms | 3.2 ms |
| 8 GB, live runs to 60 s ahead, the tail made by new runs | 23.5 ms | 18.3 ms | 10.3 ms |
| 40 GB, the same | 46.0 ms | 33.1 ms | 13.6 ms |

In the 40 GB film with live runs `scheduleTail` took 55 % of the forecast's
time, placing the tail for the held test 25 %, production and the link together
5 %. What a scenario still costs with new runs in the tail is those runs'
stages, which have to stay (5.1). `T` was equal to the last bit, or absent in
both, in all of 7,939 random inputs for which both the whole forecast and the
scenario name the services (12,500 inputs, 500 of them with 1,500 or 2,000
pieces a track); 5,797 of them had a positive `T`. In 1,129 more the whole
forecast refused after the link: 1,110 for the room and 19 for a tail source
that gives nothing. Of other inputs, 618 refused for the room were run again
with room, and `T` was the scenario's in all.

A 30 s wait in which the page reports every 1.5 s and every report closes a
window has 20 forecasts and 1 to 19 windows. At the field median of 106 ms
(1.2.3) and the least ratios measured above (5.1 with live runs to the end,
2.3 with new runs in the tail):

| | Scenarios | Time on the event loop | Longest hold |
|---|---|---|---|
| Whole forecasts, a support for each forecast | 190 | 20.1 s | 106 ms |
| Stopped, supports at 1, 2, 4, 8 and 16 windows | 31 | 0.64 s (2 % of the wait); 1.43 s (5 %) with new runs in the tail | 21 ms; 46 ms |

The times of the second row are an estimate: the ratios are of the Mac, the
median is of the field host. The line's own scenario time measures it there.

What that costs the delivery beside it, 12 MB over loopback HTTP, medians of 7:
68 ms alone, 1,750 ms beside 16 holds of 106 ms, 407 ms beside 16 holds of
21 ms, 789 ms beside 16 holds of 46 ms. It has no WebRTC, so how much the data
channel's send buffer hides is not known.

## 8. What leaves the forecast

1. The support has a line of its own, `completion support`, with the session,
   the consumer, the number of scenarios that ran, their time with their turns,
   and the answer of section 6 as JSON. The number is 0 when the point run
   already named an unsupported service or the fragments are held, and the
   number that ran when a scenario found an unsupported service. A support that
   ran a scenario always writes its line: section 7 decides beforehand whether
   it runs. One that ran none writes it when the action or the list of
   unsupported services differs from the last line's, or that line had
   scenarios.
2. The `playback readiness` and `readiness parts` lines do not change.
   `firstRequiredServices` is deleted before the answer, as
   `firstRequiredStages` is, and is not in the kept result. Showing a number to
   the viewer is torrent-tv/meta#264; joining predictions to outcomes is
   torrent-tv/meta#265.
3. Observations reach the function beside the forecast's input, not in it, so
   the marks of a kept result (`stored-forecast.js`) do not change.

## 9. Worked example (AC-1)

Film 40 s, position 0, nothing held, source complete. Two required tracks,
`video` and `audio`, 10 pieces of 4 s each. A piece not made weighs 1,000,000
bytes (8 Mbit) on `video` and 100,000 bytes (0.8 Mbit) on `audio`. Each track
has a live run that has opened, over the whole film. Every encoder reading has
the scope `[video, audio]`. Both first fragments are requested; init and
playlist are held.

Cuts, sent (page ms) / received (proxy ms): 10,000 / 510,000; 20,000 /
520,050; 30,000 / 530,020.

| Observation | Window 1 | Window 2 |
|---|---|---|
| `video` encoding: film s / working s, at | 4 / 2 (2x), 515,000 | 4 / 4 (1x), 525,000 |
| `audio` encoding | 4 / 4 (1x), 514,000 | 4 / 1.6 (2.5x), 524,000 |
| link, completed | 4 Mbit/s, 12,000 | 8 Mbit/s, 22,000 |
| page, `video` fragment of 1,000,000 bytes, buffered | 100 ms, 15,000 | 200 ms, 25,000 |
| page, `audio` fragment of 100,000 bytes, buffered (no overlap with the other) | 10 ms, 16,000 | 20 ms, 26,000 |

The page's rate is 110 ms / 1,100,000 bytes = 1e-7 s per byte in window 1 and
2e-7 in window 2. The encoders trade speed: one is fast where the other is slow.

Window 1:

1. `video` #0 is made at 4 / 2 = 2 s, sent 2 to 4 s, processed 4 to 4.1 s.
2. `audio` #0 is made at 4 / 1 = 4 s, sent 4 to 4.2 s, processed 4.2 to 4.21 s.
3. Completion: max(4.1, 4.21) = **4.21 s**.

Window 2:

1. `audio` #0 is made at 1.6 s, sent 1.6 to 1.7 s, processed 1.7 to 1.72 s.
   `audio` #1 is made at 3.2 s and sent 3.2 to 3.3 s.
2. `video` #0 is made at 4 s, sent 4 to 5 s, processed 5 to 5.2 s.
3. Completion: max(5.2, 1.72) = **5.2 s**.

Both encoders run until 20 s in window 1 (`video` 40 / 2) and 16 s in window 2
(`audio` 40 / 2.5), after both completions, so only effective rates serve
before them.

Support: {4.21 s, 5.2 s}, probability 1/2 each. Point: weights p/T are
0.118765 and 0.096154, half their sum is 0.107459, the first already exceeds
it: **4.21 s**. Immediate probability 0, support count 2, least 4.21, most 5.2,
expected relative error 1/2 x 0 + 1/2 x (0.99 / 5.2) = **0.095192**.

Independent resampling would add completions that were never observed: `video`
at 1x with the link at 4 Mbit/s and the page at 1e-7 s per byte is made at 4 s,
sent by 6 s and processed at 6.1 s. The two completions above were checked on
the current `predictPlaybackReadiness` with each window's rates given as its
input: 4.21 and 5.2.

Unsupported variant (AC-3): the same with one `audio` piece. In window 1's
rates `audio` ends at 4 s, and from 4 s, before `audio` #0 is in the page at
4.2 s, `video` runs alone, outside the scope of its readings: `encoding` of `video`, resource
`processor`, term `intrinsic-cost`, reason `no-matching-sample`.

## 10. Decisions

1. 2026-12-25. A window is cut by page reports, not by clock arithmetic.
   Placing a page sample on the proxy's clock needs the report's transit, which
   nobody measures.
2. 2026-12-25. One report interval is not the window. In a field log of
   2026-12-25 two picture pieces took 2.3 s and 4.3 s to make and reports came
   every 1.5 s, so one interval would seldom hold every service.
3. 2026-12-25. Equal probability per window. Weighting by duration would count
   a window more because its slowest service finished later, which is already in
   its rates.
4. 2026-12-25. The intrinsic price, openings, copies and the arrival plan are
   named, not held fixed. A single value held fixed in every scenario is a
   distribution with no spread that nobody observed.
5. 2026-12-25. Rates are averaged over what a window holds by the existing
   summaries. A finer division would repeat one slow observation in several
   scenarios and overstate the support.

6. 2026-12-25. The request does not wait for the support, which is said only in
   the log. Its scenarios still hold the event loop that delivers the media, so
   the viewer's wait can grow by them: the cost is bounded and stated (section
   7), not absent. A worker thread would take them off the loop, but the input
   holds functions of the memory's and the inputs' owners, which cannot be
   handed to one; copies of those rules would be a second owner of them.
7. 2026-12-25. A scenario stops after a pass, not at a time. Production and the
   link could stop at `T` only if they ran as one simulation, each asking the
   other for the next event; they are 5 % of a forecast with live runs.
8. 2026-12-25. Supports are made at twice the windows of the last one. The
   factor 2 is chosen, not measured. With a factor `g` the scenarios of an
   action are fewer than `g / (g - 1)` times its largest support's, and the
   last support has more than `1 / g` of the windows there are; `g² / (g - 1)`,
   the product of the two costs, is least at 2. Making no more scenarios than
   there were fresh forecasts needs no factor, but while each report adds a
   window it allows no support of more than 2 windows in a 30 s wait.
9. 2026-12-25. The list of services ends at `E`, not at `T`. Between them only
   the page's processing of what is already in its queue is left, so a price or
   an opening that begins there was a reason to refuse a completion it could
   not change.

## 11. Consequence known in advance

Many waits will be answered with names, not numbers: a run that is opening, a
piece waiting for its planned arrival, a track that has no fragment in the page
yet. The log then says which observation is missing, which is what a later
change needs to know.
