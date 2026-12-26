# Design: keep every link reading

Times of day are UTC, 2026-12-25. Code lines are of 0539f8de (v2.111.2).

## 1. The two stops

| | run 4, 20:16:54.234 | run 2, 17:02:41.944 |
|---|---|---|
| answer | ready | ready |
| media ahead of the piece that stopped | 8.42 s | 20.83 s |
| reading used | 47.06 Mbit/s: sound #3, 169 KB in 29 ms | 262 Mbit/s: a 64 KiB probe in 2 ms |
| the transfer that mattered | picture #1, 14,720,457 bytes in 13,624 ms, done before the forecast and replaced by the next sample | picture #1, open for 37 s, 14.53 of 14.72 MB received |
| picture #2, 11,647,973 bytes | priced at 1.98 s, came 12.7 s after the answer | came 44.6 s after the answer |

`rateCurve(input.linkReadings)` (`playback-readiness.js:520`) reads the last reading only. The page reports one sample
(`linkSample*`), `Viewer` keeps one, and `ViewerRequests` adds it when a forecast runs: 8 of the 62 samples of run 4
were ever held.

Why the transfers were slow is not the subject here: the proxy's own delivery on a loaded host is a task of its own.

## 2. The rule

S bytes will take as long as the last S bytes took. The transfers kept are laid on the page's clock, each from its first
byte to its last, its bytes spread evenly. Going back from the newest moment, only over time when at least one transfer was
on the link, `D(S)` is the time passed when S bytes are covered. Past the kept bytes, `D(S)` grows at their overall rate.

The link serves its jobs one after another, so the jobs share one replay: a job of `b` bits after `s` bits already
served takes `D(s + b) - D(s)`. The sum is `D` of all the bits, however they are cut into pieces and in whatever order.

There is no window, weight or fitted value. One number is chosen, the bound on memory: 256 transfers.

## 3. The replay over saved logs

1909 log files of the saved sessions, page and proxy, `.gz` included (one is not a gzip file; files over 400 MB were left out).
After removing repeats: 35,840 media transfers in 73 sessions, of them 5,860 of at least 1 MB in 40 sessions. Each was
predicted at its release from what had finished before; actual is the page's `transferMs`. "Short" and "long": more than
0.5 s too short or too long. A window of 120 s was the look-ahead of the present history.

Transfers of at least 1 MB:

| rule | median error, s | P90, s | short | long |
|---|---|---|---|---|
| the newest reading (present) | 0.30 | 1.26 | 18.2% | 14.7% |
| bytes over the union of busy time, 30 s | 0.25 | 1.06 | 15.0% | 12.4% |
| the same, 120 s | 0.25 | 1.10 | 16.7% | 11.5% |
| a fixed part per request plus bytes over rate, fitted over 120 s | 0.25 | 1.10 | 15.7% | 12.6% |
| the last S bytes, whole readings | 0.26 | 1.10 | 14.8% | 13.7% |
| the last S bytes, media only (chosen) | 0.27 | 1.11 | 15.2% | 13.9% |

The groups that matter, present rule against the last S bytes (the last row with media only, the others with probes too):

| group | transfers, sessions | median | P90 | short | long |
|---|---|---|---|---|---|
| newest reading below 1 MB (both stops) | 364, 30 | 0.70 to 0.29 | 2.77 to 1.36 | 52.7% to 20.9% | 8.5% to 11.0% |
| a forecast at most 5 s before | 1207, 37 | 0.33 to 0.30 | 1.47 to 1.29 | 21.3% to 19.2% | 15.4% to 13.8% |
| host processor at 90% or more | 798, 21 | 0.36 to 0.35 | 1.45 to 1.36 | 20.4% to 20.7% | 19.2% to 17.9% |
| event loop P99 at 500 ms or more | 258, 17 | 0.56 to 0.54 | 2.42 to 2.08 | 32.9% to 33.3% | 21.3% to 18.6% |
| newest is a probe, media known | 96, 21 | 0.49 to 0.32 | 1.52 to 1.10 | 40.6% to 18.8% | 5.2% to 9.4% |

The limits 1 MB, 5 s, 90% and 500 ms only divide the table. On a loaded host no rule is better: the load comes and goes
between transfers, and what is past does not say it.

The jobs priced together, the time to bring the next transfers (sum at least 1 MB):

| next | cases | present: P90, short | each job alone: P90, short | one replay (chosen): P90, short |
|---|---|---|---|---|
| 2 | 10,254 | 1.50, 20.7% | 1.26, 16.5% | 1.22, 16.2% |
| 5 | 19,465 | 2.39, 21.7% | 1.89, 17.9% | 1.66, 16.1% |
| 8 | 32,458 | 2.42, 18.4% | 1.89, 15.3% | 1.53, 12.7% |

The next 120 s of transfers (at least 20 MB, 228 stretches), which is what the rest of the film rests on: predicted over
actual, P10 to P90, is 0.22 to 1.68 now and 0.86 to 1.42 with the replay.

A transfer in progress, at least 1 MB, its remaining time predicted (1,789 moments, 43 sessions):

| rule | median | P90 | short | long |
|---|---|---|---|---|
| present | 0.43 | 2.41 | 37.8% | 8.2% |
| the last S bytes, finished transfers only | 0.26 | 1.26 | 19.6% | 10.6% |
| with the open one's bytes between two reports (chosen) | 0.25 | 1.24 | 17.1% | 11.9% |
| with the open one from its exact first byte | 0.24 | 1.26 | 16.1% | 12.2% |
| with the open one from its release or first report | 0.41 | 1.76 | 7.9% | 36.2% |

How much to keep: 120 s, the newest 64 and the newest 256 give the same errors (P90 1.11, 1.10, 1.10 s). In 120 s a viewer
had 58 transfers at the median, 151 at P99, 187 at most. 256 holds every one of those, so the windows of the completion's
support, which reach back 120 s, lose none.

The two stops:

- Run 4: `D` of 11,647,973 bytes is 0.029 s for the sound and 10.62 s of picture #1: 10.65 s against 8.42 s. Not ready.
- Run 2: the rest of #1 and then #2 end at 31.4 s against 20.83 s. Not ready. With finished transfers only they end at
  12.9 s, which says ready: the open transfer is needed.

What the logs do not show: a transfer's share of a link that another transfer uses at the same time is inside its own
time; the wait before the first byte is not in `transferMs`; the progress of an open transfer is known at the page's lines
of every 5 s; 3,431 of the transfers of at least 1 MB have no line of the host's load near them. The bytes of an open
transfer in run 2 are the channel's bytes less those of the probes beside it.

## 4. The transfers kept

`LinkTransfers`, one per `Viewer`, is the only owner. It is the viewer's and not an output's: one link carries every
output. `Viewer.report` gives it every report it accepts, so nothing depends on when a forecast runs.

- **Finished**: `fragmentService[track].media.samples`, on the link from `loadFirstByte` to `loadEnd`. Every report
  repeats the samples of the last 30 s. `operations` counts all samples since the page's epoch began, so the new ones are the
  newest `operations - previous operations`. A repeated report adds none, and a lost one is made good by the next within
  30 s. A sample without both times, or with no time between them, is not used. Init segments, playlists and probes are not
  transfers of media and are not kept.
- **Open**: an open `requestDemand` request whose path names a media fragment. The page states no first-byte time, so the
  stretch begins at the first report with bytes in it, and has the bytes that came after that report. A stretch with no new
  bytes still counts as busy time: the link was asked and brought nothing.
- **An open request that closes**: when it completed, its stretch goes and the fragment's own sample stands in its place, so its
  bytes are never counted twice. The sample is recorded once the fragment is parsed; a report between the two has neither. When it
  ended in any other way there will be no sample, and its stretch is kept.
- **A request that a report lists neither as open nor as closed**: its stretch goes. The report's lists are cut to a number of
  entries, so the page may have completed it, and its sample would then count its bytes a second time. A request whose received
  bytes went down began again: its stretch begins again too.
- **When they are read**: at the start of a run, before the statistics of the source are awaited, with the rest of what the
  viewer's reports gave. A report that comes during that wait belongs to the next run.
- **Clock**: the page's, for order and durations only; it is never compared with the proxy's. A new page clock (`clockEpoch`) clears
  all. A new `appendEpoch` on the same clock starts the count of samples again and keeps the
  transfers. A new `requestDemand.epoch` lets the open stretches go: the page's ledger counts attempts from 1 again, so one id
  names two requests, and nothing says how the earlier one ended.
- **Bound**: the newest 256 by their end, and at most the 64 open requests a report may have. With 320 transfers one
  curve and 40 prices take 0.5 ms at the median and 2 ms at most (200 runs on the Mac).

A page can state false numbers. They reach the forecast of that viewer alone, as its link sample does today. All fields
are validated where they enter (`fragmentServiceSnapshot`, `requestDemandSnapshot`).

## 5. The contract with the page

No field is added. The net report, every 1.5 s, has `fragmentService`, `appendSnapshotAt`, `appendEpoch`, `requestDemand`
and `captureClockEpoch`. Its size does not change (580 reports of three runs: median 21,497 bytes, at most 29,667).

A field with the first-byte time of an open request was measured and left out: 16.1% short instead of 17.1%, and 0.02 s at
P90 the other way. So the server is not released, and no order of releases exists.

## 6. Every reader of the link's readings

| reader | now | after |
|---|---|---|
| near transfers (`scheduleLink`) and the film's rest (`scheduleTail`) | newest reading | the replay; the newest reading until there is a media transfer |
| completion support | link samples a forecast held, by window | media transfers that finished in the window, or every finished one of the input when the window has none; open ones never; link samples while the input has no finished one |
| kept result (`stored-forecast.js`) | `linkReadings` is progress | `linkTransfers` is progress too: a new transfer does not end a kept wait |
| readiness line | `link` | `link` as it was, and `linkReplay` |
| `inputCaptures.link` of the answer | captures of the link samples | the same |
| quality offer, output opening, stream rate, source priorities, wait estimate, calibration | the page's median `linkMbps` or its `linkSampleAgeMs`, not `linkReadings` | the same |

## 7. The five answers

1. The viewer: the start waits when the picture's own last transfers say the next piece cannot be there in time. Prices too short
   by more than 0.5 s fall from 52.7% to 20.9% when the newest reading was a small one, and from 37.8% to 17.1% beside
   an open transfer. Prices too long rise there by 2.5 and 3.7 points, and fall by 0.8 points over all.
2. To build: one new file and six small edits in the proxy.
3. To keep: one owner, one memory bound, no fitted value, no new wire field.
4. Alternatives: a 30 s window scores up to 0.06 s better at P90 and needs a chosen window; a fixed part per request gains
   nothing; whole readings are not monotone in S.
5. Undoing it is the revert of one commit; no stored data or contract changes.

## 8. Round 2: a hold the link can no longer shorten

The review of torrent-tv/proxy#171 found a start held for ever: the 22 fragments that fill the first 120 s of run 2, 89.9 MB
at 5.54 Mbit/s, a film of 7,195 s at 7.0 Mbit/s, the loader idle at its limit. The forecast states 1,748.5 s now and an hour
later, because no transfer comes that could change the price.

### What a wait brings

hls.js asks for no fragment at or beyond the position plus its forward limit, and before the start the position
stands. The forecast already says so: such media is `gated`, not asked for until playback advances. But it still let the whole
delay count as time in which the link brings it: `scheduleTail` starts the gated bits right after the last transfer and takes
from their end only the media ahead. The delay is then false whatever the price is. The code of 0539f8de had the same
fault: with a sample of 5.54 Mbit/s it states the same 1,748.5 s for the same full page. There, the probe the page sends
every 30 s while it waits changed the price sooner or later, which hid the fault.

A wait therefore helps such media only until the page is full and until what is late is ready. Section 9 gives the rule. The first
form of it, a delay of at most the time until the page is full, was wrong where the source or the encoder is late.

### What a probe foretells

A probe goes the same way as a fragment: a request to the proxy's own HTTP server and then the bulk channel. It is
smaller and its bytes are not read from the disk: 1,971 probes in the logs are 2 MiB at the median, 339 ms. The next picture
fragment of 1 MB or more, with nothing open and the probe newer than the last fragment, 94 cases in 21 sessions:

| foretold by | rate foretold over actual, median (P10 to P90) | short by over 0.5 s | long by over 0.5 s |
|---|---|---|---|
| the newest probe | 1.66 (0.75 to 4.32) | 41% | 4% |
| all probes since the last fragment | 1.63 (0.62 to 3.79) | 39% | 7% |
| the last media transfers | 0.93 (0.49 to 1.89) | 13% | 15% |
| after 30 s or more with no media (57 cases, 19 sessions): the newest probe | 1.55 (0.60 to 4.32) | 32% | 7% |
| the same: the last media transfers | 0.86 (0.39 to 2.19) | 12% | 21% |

A probe says 1.6 times more than the link then brings, also in the idle state. It is not made a price.

### The candidates

Rebuilt from the saved lines and transfers with the reviewer's scripts: 73 releases, 3 of which stopped the picture; 46
forecasts of run 2; 34 positions whose next 120 s are in a log. "Too long" is against the arrivals the log knows, which
reach only 6 to 48 s ahead in run 2. "Without end" is the full page of the review with a probe of 100 Mbit/s and 1.6 MB every 30 s.

| rule | let go, then stopped | good starts held | run 2, over 60 s too long | largest wait stated, run 2 | full page without end |
|---|---|---|---|---|---|
| newest sample (0539f8de) | 3 | 0 | 7 | 2,420 s | no, by the probe |
| replay (5d50b2d3) | 1 | 0 | 32 | 9,145 s | yes |
| replay and the limit (chosen; the rule of section 9 gives the same numbers) | 1 | 0 | 20 | 265 s | no |
| probes among the transfers | 1 | 0 | 32 | 7,254 s | about 15 probes, 7 minutes |
| probes and the limit | 1 | 0 | 18 | 233 s | no |
| probes alone when newer and nothing is open | 1 | 0 | 32 | 9,145 s | no, by the probe |
| the same and the limit | 1 | 0 | 20 | 265 s | no |

All 34 positions are released with a full page under every rule. The one start let go wrongly was 0.8 s late. The two that are held are
the two of run 2. "Probes alone" let the second of them go after 81 s where 91.5 s were needed. Beside the limit a probe
changes nothing but two forecasts, so the limit is the only rule added.

### The long waits of run 2

32 of its 46 forecasts stated over 60 s too much. It is the same fault: 9,145 s of delay counted time in which a full
page asks for nothing. The page shows the stated delay as the remaining time (`startGateSeconds` of the wait's estimate), so the
viewer read hours. With the limit the most is 265 s, the time to fill 120 s of film over that link. 20 are still over 60 s: the
wait up to a full page, while the log knows no more than 48 s of what followed. They say what the forecast wants, a page as full
as it can be before a film that comes slower than it plays. The start of run 2 at 17:02:41 is held, with about 225 s stated.

### The reporter's epoch

Section 4, "Clock". Three reports, 100 bytes at 1,000 ms and 400 at 2,500 of one reporter and 900 at 62,500 of the next, gave
one stretch of 61.5 s.

The page does not change: it already states its limit and its epoch.

## 9. Round 3: how long a wait helps

The second review of torrent-tv/proxy#171: with a limit of 60 s and the piece at 60 s here in 100 s, the head bounded the wait at
44.2 s and the film then stopped 135 times, 54 s in all; a wait of 98.2 s has no stop.

### Derivation

Let L be the limit, x the distance of a piece from the position, P when it is made and its source is here, w the wait. One sentence:
the page asks for a piece beyond the limit at w + x - L plus the stops so far, and it comes over the link once it is asked for, is ready
and the link is free. With K the wait plus the stops up to a piece and s the time it takes on the link:

`in page = max(in page of the one before, P, K before + x - L) + s`; `K = max(K before, in page - x)`; first K = w.

Only maxima and sums occur, so K after piece j is `max(w + a, b)`: `a` is the stops up to j with everything ready and the page full, `b`
what the late media alone forces. More waiting changes nothing for j once `w = b - a`. That is, with

- `first(j)`: when j is in the page as forecast: for each late piece i up to j, `P(i)` plus the link time of everything from i to
  j, and likewise from the moment the page is full;
- `second(j)`: when j would be in the page, counted from the start of playback, if the page were full and all ready:

`w(j) = first(j) - max(second(j), x(j))`, and the wait is the largest over j, at least 0. For one late piece on a link that
keeps up it is `P + s - x`. On a link that does not, it is `P + L - x` less the time the link is behind by then. Without a limit
`second` does not exist and the rule is that of 0539f8de. With everything ready it is 0 for a full page.

The schedule is not made again for a wait: `second` is one pass over the pieces of the near window beyond the limit, and a sum for the rest
of the film; `first` adds, for each late piece, the link time of what follows it. For the rest of the film j is taken at its end and at each late piece's own end.

The forecast's time of a near piece beyond the limit comes from a pass of its own in media order, not from the link's schedule, which
lets one track's pieces past a late piece of the other. Its end is already the latest over the runs of the near window's late
pieces, so to the end of the film they are one run. A track with pieces still to make in the rest of the film has a run from the
first and the last piece of every unbroken stretch of them: in one stretch the time a piece is made and the link time that follows it both change
evenly from piece to piece, so the latest is at one of the two ends. Made pieces between two stretches
take link time but no encoder time, so the latest can be at an inner end: with pieces 30 to 49 and 141 to make at half the film's speed and
4.4 s of link for a piece it is piece 49, and runs from the first and the last alone state 0 s where 8.4 s are needed. Of 1,440 drawn
scenes with two or three stretches 38 stopped longer than the bound of AC-25 with those two runs, none with a run at every end. The stretches are found in one
pass over the missing pieces, and a run costs the same whatever follows it: with every second of 3,000 tail pieces missing (1,500 stretches) a forecast takes
1.1 ms against 0.8, with all 3,000 missing 0.6 ms as before (medians of 60).

The piece that ends at the position is in neither pass. hls.js 1.7.5 looks for its next fragment at the end of the media it holds from the
position on (`targetBufferTime = bufferInfo.end`, `stream-controller.ts` and `audio-stream-controller.ts`), and its search passes by a
fragment that ends at or before that time (`fragmentWithinToleranceTest`). So a page that holds the position never asks for that piece, and
playback only moves away from it. A page has the position without it after a seek, outside what it holds, to a piece's start. It has no distance and no stops; it was counted with
a distance of -4 s and 8.4 s of stops, which cut 76.2 s to 69.8. A delay for its source or its encoder was counted as well: 244.2 s for a piece no page
asks for. The piece that contains the position needs no rule: if the page lacks it there, the stream is not at its limit, so the
piece is asked for at once and is not beyond the limit. All of this is by track. Only a piece the page names as the one it loads, or one that ends at a position the page
does not hold, is priced as before.

In 1,200 drawn scenes whose page holds exactly from the position on, 55 stopped longer than the bound of AC-25 before and none after. The grids below do not change.
Of the 2,715 saved forecasts with the page's demand 121 had a stream at its limit. The lines do not name such a piece: none is held by a
piece before the first required one, and none of the 8 on an even grid is within 0.25 s after a piece's start; the other 113 are on key frames, whose starts the lines do not give.

What it covers beyond delivery: a delay for production or the source is not shortened by a wait either where the link is the slower one.
A film whose encoder runs at half its speed and whose link brings 4 s in 8 s stops 364 s with a wait of 0 and with one of 284 s.

What the page opens itself while it waits, its probe of the link, does not count for a wait: it begins `second` later too. Otherwise each
new probe would hold a full page again.

### Compared

The judge is the reviewer's page model with a stream for each track. "Least" is the least total of stops any wait reaches, and the smallest wait that reaches it.
Each cell: scenes that stop over 0.5 s longer than the least / scenes whose wait is over 5 s longer than needed / the longest excess of a wait.

| scenes | 0539f8de and round 1 | round 2 | the review's form | this rule |
|---|---|---|---|---|
| 240, limits 60 and 120 s, full page | 51 / 48 / 754 s | 96 / 0 / 1 s | 53 / 9 / 8 s | 0 / 0 / 1 s |
| 240, limits 16 and 60 s | 1 / 72 / 1,051 s | 94 / 0 / 1 s | 1 / 42 / 9 s | 0 / 0 / 1 s |
| 240, two tracks | 60 / 70 / 1,495 s | 116 / 0 / 1 s | 67 / 20 / 14 s | 2 / 7 / 11 s |
| 240, position 200 s | 42 / 47 / 864 s | 99 / 0 / 1 s | 46 / 13 / 9 s | 2 / 0 / 1 s |
| 240, two tracks, 16 and 60 s, position 200 s | 19 / 99 / 1,482 s | 109 / 0 / 1 s | 20 / 48 / 15 s | 0 / 0 / 3 s |
| 160, encoder to the film's end | 29 / 48 / 923 s | 34 / 15 / 593 s | 31 / 17 / 609 s | 2 / 0 / 0 s |
| 160, page not full, late source | 6 / 41 / 915 s | 35 / 0 / 1 s | 6 / 20 / 14 s | 0 / 0 / 1 s |
| 160, page not full, two tracks, encoder to the end | 21 / 67 / 1,316 s | 21 / 20 / 708 s | 21 / 23 / 708 s | 0 / 0 / 2 s |

In 600 more scenes of all these kinds the stops were at most 3.67 s over the least, less than the link time of one piece. The rest comes from the order of two
tracks on the link, which depends on the wait, and from the film's rest priced as one stretch.

The 2 of 240 that the review's form leaves both have an encoder that still has to make a run of pieces, 14 and 18, in the rest of the film. The
encoder's row of the forecast ends at the end of the film, not at its last missing piece, so its delay is below 0 and adds no term. The
term `P + L - x` also has no link time of what queues behind the late piece, which is most of the 53 scenes of the first row.

### The encoder's work left

In the scenes as the review built them 3 of 240 still stopped longer than with round 1, two of them those 2. `tailPlanOf` starts from the
share of the tail's pieces not made and then took off all the media a live run had processed there. The pieces that run made were so taken
off twice: the work left was short by the media between the end of the near window (or the run's start, if later) and the last piece the
run made, and the delay by that over the encoder's speed, until it read 0. The error is always towards an early start. It shows only where the
encoder's work decides the wait. The rule of this round reads that work to know when the last piece comes, so it
needs it right. The principle: whether a piece is made is said by the inventory alone, and a run's progress says only how far the piece in
hand is. So the progress is taken off inside pieces not made, as the near window does.

The logs, versions with that code (from 2.107.20): 1,478 of 6,382 forecasts with a tail had a live run past the near window by more than a piece, with a
median of 29 s and at most 1,895 s taken off twice. In 52 track readings the tail's production held the start: the stated delay was short by 28.5 s at the
median and 204 s at most. No start let go early by it was found: 48 of the 1,829 track readings had an encoder slower than the film.
The logs do not say which pieces were made, only how many, and give the encoder's last speed, not the one the forecast used.

With the work counted once: the 240 scenes of the review 0 longer than round 1, the drawn scenes of AC-25 0 of 240 (scene 63 before: a delay of 0 and stops of 33.9 s),
and 0 of 5,000 with nine other seeds (8 of the first 1,000 before).

With two tracks the wait can be longer than helps: the rule puts all that begins after a late piece behind it, but the other track's pieces that are already in
reach come while it is waited for. In 4,000 drawn scenes 48 waited over 1.5 link times of a picture piece too long, 37.8 s at most, 46 of them with a late source. It errs
towards waiting and never makes a stop longer.

A late source piece after the near window counts from the arrival of its bytes, without the time to encode it (0.2 s in AC-22), as before this round; in the
near window that time is in it (AC-23).

The logs: 73 releases (1 let go wrongly, no good start held), the 46 forecasts of run 2 (20 over 60 s too long, 265 s the most) and 34 full pages (none
held) are as with round 2. They do not say when media the page had not asked for was ready. With no stated limit 6,400 generated forecasts equal
round 1. The review's film is ready at 0 and 60 minutes. Cost, median of 60: 0.5 ms as before for 7,200 s and one late piece; 3.1 ms against 1.7 ms for
12,368 s with 3,061 late pieces.

## 10. Round 4: a page with two uneven tracks

The third review of torrent-tv/proxy#171: with everything made, a film of 76 s, a limit of 60 s, 48 s of the picture and 28 s of the sound held and
4.12 s of link for a piece of each, the head states 22.8 s, 0539f8de 6.3 s, and neither stops.

### What full means

Read in hls.js 1.7.5:
- the picture's loader stays idle once its own buffer is `getMaxBufferLength` long (`stream-controller.ts`, `doTickIdle`), the soundtrack's once
  its own is `hls.maxBufferLength` long (`audio-stream-controller.ts`, `doTickIdle`), which is the picture loader's value. So each stream stops at the same limit by itself;
- the soundtrack also waits while its next fragment starts after the end of the one the picture is loading (`atBufferSyncLimit`). An idle
  picture does not hold it.

So a page is full once every piece of either track that begins before the limit is in it, and before playback no other
media goes on the link. The link schedule chains a stream's near pieces past the limit too. The stream ahead
so put pieces beyond the limit before the other's pieces inside it; the moment of the page being full had their link time, and the pass of
section 9 added it again. The error is that link time: 16.48 s in the review's scene, four pieces of 4.12 s.

The moment is therefore the last completion of a link schedule of its own, over the jobs that are not beyond the limit. The rest of section
9 stays. The delays for media before the limit stay on the full schedule, as on 0539f8de: once playback goes on, the stream ahead does ask for its
pieces beyond the limit while the other is still filling.

### The source and the encoder late together

`made` of a stretch's end took the encoder as working from the start, whatever source was missing. Pieces are made in film order, so an end after a late piece is
not made before the arrival of that source plus the work from the late piece to the end. One pass over a track's
missing pieces in film order keeps the largest `arrival - work before the piece`; the late piece itself stays a source run, without its encode time (section 9).

### Compared

One generator over every dimension at once: one or two tracks, sizes from equal to 1:20 and either the larger, a limit of 16 to 120 s, position 0, 200 and inside a piece;
all full, held equally, one full, held unequally, one empty; a film that ends before, at or 13 to 1,800 s past the limit; one to three late stretches,
a part-made piece, an open request, processing on the page. The judge is a page model written from the hls.js code above, which equals the reviewer's in 2,160 of 2,160 runs without processing.
A stop is long over the bound of AC-25; a wait is long over 5 s and 1.5 pieces more than needed. Cells: count (largest excess in seconds).

| 1,694 scenes, nothing, the source or the encoder late | long stops | of them longer than 0539f8de | long waits | of them longer than 0539f8de |
|---|---|---|---|---|
| 0539f8de | 48 (155.7) | | 403 (3,337) | |
| f6505ee2 | 9 (29.3) | 2 (4.6) | 103 (75.8) | 33 (59.9) |
| the review's direction | 13 (37.9) | 3 (7.4) | 24 (17.1) | 12 (59.9) |
| this rule | 13 (37.9) | 3 (7.4) | 24 (17.1) | 12 (59.9) |

| 1,152 scenes, source and encoder late together | long stops | of them longer than 0539f8de | long waits | of them longer than 0539f8de |
|---|---|---|---|---|
| 0539f8de | 92 (247.9) | | 259 (2,540) | |
| f6505ee2 | 55 (281.3) | 11 (281.3) | 38 (76.3) | 23 (23.1) |
| the review's direction | 55 (281.3) | 11 (281.3) | 26 (76.3) | 16 (16.8) |
| this rule | 25 (27.6) | 4 (17.4) | 28 (76.3) | 18 (159.8) |

The 159.8 s and the 59.9 s are waits 9.3 and 8.9 s longer than needed, where 0539f8de started early and stopped 150.9 and 51.5 s.

Followed to the start with a forecast every 1.5 s, 201 scenes that need at most 300 s: 0539f8de stops long in 5 and starts late in 2, and in 37 had not started 250 s
after the moment needed. f6505ee2 2 and 1, the review's direction 3 and 0, this rule 1 and 0; none of the three stops longer than 0539f8de beyond the bound, and all start.

### What is left, and why

With one track and one thing late: no long stop and 1 long wait (8.9 s) in 404 scenes. With two tracks the rest is the order the link serves them in. After the start the stream ahead asks for a piece every 4 s while the other still fills,
and how many go first depends on the wait itself. In 861 scenes of two tracks the least useful wait differs by more than the allowance above between four orders (one transfer at a time or the link shared, the soundtrack bound to the picture or not) in 59, by 128 s at
most. The proxy does not know the order. Of this rule's 8 long stops there 2 are long under every order, of its 15 long waits 9; 0539f8de has 12 and 227. The few stops longer than f6505ee2's are
scenes where the time counted twice happened to cover this. An exact answer needs the page played through for each wait tried, and an order that is not known, so no closed rule as simple has neither fault.
The 9 waits are at most 17.2 s longer than under any order; 8 have a late source or encoder, as in section 9:
the other track's pieces in reach come while a late piece is waited for.

Not modelled: the soundtrack held by the picture (`atBufferSyncLimit`) while a piece of the picture is late. Where that decides, the sound has to fill after the late piece came. In 240 drawn scenes of
pages held unequally with a late source and slow links 39 stop long (108 s at most), 34 (73.3 s) on 0539f8de. A trial that chains a sound piece after the picture's piece before it gave
10 (67.7 s) there; in the 1,694 scenes it gave 11 long stops for 13 but 27 long waits for 24, the largest 47.5 s for 17.1, and it changes answers without a stated limit. It is a rule for media before the limit and not part of this change.

Cost, median of 80: 0.76 ms against 0.69 for 12,000 s and two tracks; median of 40 with all 2,970 pieces from 120 s on late in source and encoder: 2.6 ms against 2.2.

The log replay was not run again: its own form of the rule never had the time counted twice.
