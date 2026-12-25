# Design: completion-services-by-decision

Issue: torrent-tv/meta#263. It replaces, in `archive/2026-12-25-joint-service-observations/design.md`: rule 2 of
section 3 ("begin at or after `E`"), the rows of its table for `encoding`, `download`, `planned-arrival`, `run-open`
and `input-copy`, and decision 9 ("ends at `E`"). Everything else there stands.

## 1. Facts

1. `scheduleLink` (`services/viewer/link-schedule.js`) serves, whenever the link is free, the job with the smallest
   key `[gated, eligibleAt, releaseAt, order]`. A job's eligibility is the latest of its readiness, its release and
   the completion of what it waits for. The choice is made before the transfer runs.
2. The page takes fragments in the order it learns of them. `L` is the first required fragment last in that queue and
   `E` the latest moment at which `L` or a fragment ahead of it enters the page.
3. The released rule names what begins before `E`. Between the link's choice of a fragment and its entry lies its
   whole transfer: 2 s for the picture's first piece in example 3.4. Work that begins, or has begun, for other pieces cannot get in front of
   it.
4. Field runs of 2026-12-25, proxy 2.111.0, `proxy-window.log` of `session-logs-2026-12-25-ttv263` and of
   `session-logs-2026-12-25-ttv263-run2`: 36 `completion support` lines, each read with the `playback readiness` line
   before it:

   | Lines | Why |
   |---|---|
   | 8 | immediate: the fragments are held |
   | 10 | the forecast refused before a schedule: `encoder-run-stopped` 5 (torrent-tv/meta#535), `copy-service-unavailable` 2, `init-size-unavailable` 2, `request-demand-unavailable` 1 |
   | 9 | the page's processing of a required track unmeasured |
   | 2 | a first required fragment was still being made: the named services matter |
   | 7 | every first required fragment was made or held, its request released and its init retained: the named encoders, openings, copies and plans do not matter |

   In all 7 lines at least one joint window held a link reading and a processed fragment of each track named for the
   page.
5. A planned arrival has no beginning in the schedule, only a planned time. Example 3.2 shows one planned at 10 s,
   after `E` = 4 s, that moves the completion from 4.1 s to 5.1 s when it comes at 1 s.

## 2. The rule

### 2.1 The link's last choice

`decidedAt` of a transfer is the latest `eligibleAt` among the jobs the link had chosen, that transfer's own included,
when it entered the page. A fragment that waits for its init enters with it, so the init's eligibility counts. Let `D`
be `decidedAt` of `L`.

| Service | Named when |
|---|---|
| `page-processing` of a track | unchanged: a fragment of the track is `L` or ahead of it in the page's queue |
| `delivery` | unchanged: a transfer with bits to send starts before `E` |
| `encoding` of a track, with and without `term: "intrinsic-cost"` | the track is first served that way before `D` |
| `run-open` of a track | a chain of the track comes to an opening longer than 0, a live run's remainder included, before `D` |
| `input-copy` | the first copy is served before `D` |
| `download` of a source | the first transfer priced from the measured rate for a near piece starts before `D` |
| `planned-arrival` of a source | the schedule first asks for bytes that rest on a plan of that source before `D` (2.2) |

What begins exactly at `D` is not named.

An immediate completion (all first required fragments held) has no `L`, `D` = 0 and an empty list, as before. A
completion that never comes rests on everything the schedule put to work, as before: `D` and `E` are then infinite. A
required track with unmeasured processing gives the list of those tracks alone, as before.

### 2.2 When a plan is asked for

An arrival rests on a plan when the piece itself waits for a planned arrival, or when its arrival is later than 0 and
an earlier piece in media order waited for one: downloads queue behind each other, so an earlier plan moves the later
transfers.

The schedule asks at three places:

1. a chain comes to a piece still to make and waits for its bytes: at that time, 0 included, also when they are here
   by then;
2. a new run chooses its stretch: for each piece it looks at, at the admission, when that is later than 0;
3. a run fed packet by packet starts a piece and looks at the next one: at that time, when it is later than 0.

At 2 and 3 a question at 0 has one answer, "not here": what is planned comes after the snapshot. At 1 the chain then
waits, and the end of the wait is the plan's. Only pieces of the near window ask: the tail is made without waiting for
its bytes. The second look of a packet run at its next piece, after the piece is made, finds only bytes it already
took: no new question.

### 2.3 Why it is exact

Claim: a service that is not named, made faster or slower, leaves the completion where it is.

1. `scheduleResources` goes from event to event and never looks ahead. A service that begins at or after `D` changes
   nothing that happens up to `D`. An amount of work is positive and a rate finite, so what it makes is ready later
   than `D`, however fast. A plan that nobody asked for before `D` changes nothing up to `D` for the same reason.
2. Hence every job ready by `D` keeps its readiness, and every job ready later stays later than `D`.
3. Each job the link chose up to the entry of `L` had an eligibility of at most `D`. By induction over the choices:
   with the same choices before it, the chosen job has the same key and every job that was not ready by `D` an
   eligibility above `D`, so the choice is the same. A gated job is chosen after all that are not gated, so theirs are
   among the choices and in `D`.
4. The same choices in the same order at the same times give the same transfers, the same queue of the page up to `L`
   and the same completion.

The scenarios need nothing new: each runs the same forecast and its own list is checked against its window.

## 3. Worked examples

All use the worked example of the archived design, section 9 (`test/no-torrent/support/completion-scene.js`): pieces
of 4 s, `video` 8 Mbit, `audio` 0.8 Mbit, both requests released, `video` first. "Priced" means that the running set
of the tracks' readings is another, so each track is served by its price: 0.5 machine seconds per film second,
capacity 1, no penalty. One encoder alone then makes 2 film seconds per second, two together 1 each.

### 3.1 Everything first required is made

Both first pieces made, nothing of them received, both tracks priced, both live runs making later pieces. Window 1 (4
Mbit/s, 1e-7 s per byte): `video` on the link 0 to 2 s, processed to 2.1 s; `audio` 2 to 2.2 s, processed to **2.21
s**. Window 2 (8 Mbit/s, 2e-7): `video` 0 to 1 s, processed to 1.2 s; `audio` 1 to 1.1 s, processed to **1.22 s**.
Both jobs are eligible at 0, so `D` = 0: only `delivery` and the page's processing of both tracks are named. Support
{2.21, 1.22}, 1/2 each; point: p/T is 0.226 and 0.410, half the sum 0.318, so **1.22 s**. The released rule names both
prices and gives no number.

### 3.2 A plan that comes early

Both windows with the services of window 1, both tracks priced, the page holding `audio` 0 to 4 s, `audio` #1 waiting
for bytes planned at 10 s. `video` #0 is made alone at 4 / 2 = 2 s, on the link 2 to 4 s, processed to **4.1 s**; `D`
= 2, `E` = 4. The `audio` chain asks for the bytes at 0: `planned-arrival` is named. Were they to come at 1 s, `video`
has 2 film seconds left at 1 s and makes them beside `audio` at 1 each: made at 3 s, delivered at 5 s, processed at
**5.1 s**. The released rule does not name the plan at 10 s.

### 3.3 A plan asked for at the last choice

As 3.2 but the page holds `audio` to the end, the readings' running set is `video` alone (2x), and it is `video` #1
that waits for the plan. Its chain comes to it when `video` #0 is made, at 2 s = `D`: not named. The completion is 4.1
s with the plan at 10 s and at 0.5 s. At 0.5 s the released rule names it and gives no number.

### 3.4 The tie, and a price that begins during the transfer

The archived scenario: two `audio` pieces, `audio` 0 to 4 s held, `video` 2x, 4 Mbit/s, 1,000 ms and 10 ms of
processing.
`video` #0 is made at 2 s: `D` = 2, `E` = 4. The price of `video` begins when `audio` #1 is made, at 4 / speed.

| `audio` | Price begins | Named | Both completions |
|---|---|---|---|
| 0.9x | 4.44 s | no | 4 + 1.01 / 1.1 = 4.918 s |
| 1.25x | 3.2 s | no (released rule: yes) | 4.918 s |
| 2x | 2 s = `D` | no | 4.918 s |
| 2.1x | 1.905 s | yes | none |

### 3.5 A made fragment that waits for its init

`video` #0 made and received in full, its init of 100,000 bytes ready at 3 s, `audio` 0 to 4 s held, services of
window 1 but for the speed of `audio`. The link's last choice is the init, at 3 s, so `D` = 3 and the measured encoder
of `audio` is named although nothing required is left to make. `audio` 2x: #1 is ready at 2 s and on the link to 2.2
s, the init 3 to 3.2 s, completion **3.3 s**. `audio` 4 / 2.9 x: #1 is ready at 2.9 s and on the link to 3.1 s, the
init 3.1 to 3.3 s, completion **3.4 s**: it did matter.

### 3.6 A plan behind which another piece's download queues

As 3.2, the page holding `audio` 0 to 8 s. `video` #1 needs 1,000,000 bytes planned at 10 s and 1,000,000 more,
`audio` #2 1,000,000, both of the last from the same source at the measured 10,000,000 bytes per second. `audio` #2
waits for no plan itself, yet its transfer follows those of `video` #1. Its chain asks at 0: `planned-arrival` is
named, the completion 4.1 s. With the plan at 0.5 s its bytes come at 0.7 s; `video` #0 has 2.6 film seconds left
then, is made at 3.3 s and completes at **5.4 s**.

### 3.7 A new run's stretch

One track, the run-admission scene (`test/no-torrent/support/run-admission-scene.js`) with 2 pieces of 1 s and
1,000,000 bytes of source, a copied original at 1,000,000 bytes per second with a header of 1,000,000, an opening of
0.5 s, encoding at 1x, pieces of 1,000 bytes on a link of 1e12 bit/s, 110 ms of the page's processing for 1,000 bytes.
Piece 0 comes by the measured 1,000,000 bytes per second, at 1 s; piece 1 is planned at 50 s. The run is admitted at 1
s and looks at piece 1 then: `planned-arrival` is named (`D` = 4). It copies the header to 2 s, opens beside 1,000,000
bytes of copy to 3 s, makes the piece at 4 s: completion **4.11 s**. With piece 1 planned at 0.9 s the stretch takes
both, the copy ends at 4 s, and the completion is **5.11 s**.

## 4. Where the facts come from

| Fact | Owner | How |
|---|---|---|
| `decidedAt` | `scheduleLink` | the running maximum of the chosen job's eligibility, updated when a job is chosen and set on a transfer where `enteredPageAt` is set |
| which plans an arrival rests on | the arrivals loop of `predictPlaybackContinuity` | the service keys whose plan a piece has waited for so far, in media order; a piece takes them all when its `sourceArrivalAt` is later than 0, else none |
| when a plan is first asked for | `scheduleProduction` | per service key, the earliest of the questions of 2.2 over every chain, returned with `firstServed` as `plans` |

`scheduleResources` does not change. A piece takes every plan waited for so far, not only those of its own queue: a
source served by another torrent can then be named with a plan it does not rest on. That costs a number, never a wrong
one.

## 5. Alternatives

| Option | Field lines of 1.4 that rest on the link and the page alone | Kept |
|---|---|---|
| The released rule | 0 of the 9 that name services | no |
| Only the critical path of `L` | not measured | no: work off the path that gets faster can take the link first |
| The link scheduled again with every piece not made ready at once, repeated until nothing not made is ahead of `L` | 7 | no: the same 7 lines for a loop and more schedules |
| Each named service changed and the forecast run again | 7 | no: a few factors prove nothing, and each costs a forecast |
| `D`, and plans noted when asked for | 7 | yes |

## 6. Measurements

2026-12-25, a scratch prototype of this design on the released files, Node 24.23.0, the owner's Mac, pure functions,
random inputs of two tracks of 12 to 2,000 pieces in the three input paths, with live, prepared and new runs, partly
received requests, inits to fetch, planned arrivals.

1. Every service not named was made 1e-4 to 1e4 times as fast, alone and all together: 0 of 283,499 changes moved the
   completion. With the released rule 45 of 10,906 changes of an unnamed plan did, on inputs whose missing bytes come
   by plan.
2. Of 3,324 inputs with a positive completion, 1,066 rest on the link and the page alone, against 254 with the
   released rule.
3. On 2,500 inputs every other field of the forecast was equal, and the stopped forecast gave the whole one's
   completion and services. A forecast took 0.39 ms at the mean against 0.43 ms before: no cost is seen.
4. With the field's own cuts, link readings and page samples and a rebuilt film, the 7 lines gave a support of 1 or 2
   completions each. Sizes of single pieces, prices, copy rate and memory are not in the log and were chosen, so those
   times say nothing of accuracy.

## 7. Limits

1. A number after a seek is a forecast at observed rates, not an outcome. Joining it to what happened is
   torrent-tv/meta#265; showing it is torrent-tv/meta#264.
2. Lines whose page processing is unmeasured stay without a number: the page sends the fragments it parsed in its last
   30 s.
3. A plan asked for in 2.2 item 3 can matter only through the memory of encoder inputs. It is named whether or not
   memory is short.
