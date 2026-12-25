# Tasks: completion-services-by-decision (torrent-tv/meta#263, parent #185)

Branch `fix/ttv-263-services-by-decision`. Pass/fail command: `npm test` in the proxy, in CI. One test file locally:
`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<name>.test.js`. Nothing here
starts a torrent: plain values and the existing fakes only.

## Acceptance criteria

| id | criterion | check |
|---|---|---|
| AC-1 | With every first required fragment made and its request released, encoders, openings, copies, downloads and plans of other work are not named, and the support has a number. | unit: spec "Everything first required is made while other work runs" (1.22 s and 2.21 s), and the same scene with a new run's opening, a copy, a download and a plan of other work; "A fragment still on the link…" without encodings. Red on e34328aa |
| AC-2 | A service that begins before the link's last choice is named, one that begins at it or later is not. | unit: spec "A price that begins while the page processes the last required fragment" (0.9x, 1.25x, 2x, 2.1x) and "A made fragment waits for its init"; `link-schedule.test.js`: `decidedAt` for a fragment gated on its init, two jobs ready at 0, and a later choice |
| AC-3 | A plan is named from the moment it is first asked for, when that is before the link's last choice. | unit: the four spec scenarios on plans: could come early, queues behind a plan, a new run's stretch, first asked for at the last choice; and the next piece of a run fed packet by packet |
| AC-4 | Changing what is not named, faster or slower, alone and all together, leaves the completion. | unit: a seeded random test over the pure forecast, factors 1e-4, 0.05, 0.4, 0.9, 1.1, 2.5, 20 and 1e4, inputs of the three input paths with plans; the count of changes is asserted to be above 0 for each kind of service. Red on e34328aa for plans |
| AC-5 | Every other field of the forecast is unchanged; the stopped forecast gives the completion and services of the whole one. | the existing tests of `playback-readiness.test.js` and `completion-support.test.js` outside the list below, unchanged; CI |
| AC-6 | On the Home Assistant host, with the released version, a seek to film already made gives a number. | open a film, wait for the picture, seek back once to film already made and not held by the page. The first `completion support` line of that seek whose `playback readiness` line is no immediate completion and which is refused neither for page processing nor for a stopped run has at least 1 scenario |

The factors of AC-4 are chosen for the test: near 1, far from 1, and both directions.

## Tasks

1. [x] Test writer: the test plan here; tests for AC-1 to AC-4 marked `todo`, each shown failing for its reason (a
       test that states what e34328aa does already is said to be so); the changed expectations below.
2. [x] Implementer:
   1. `services/viewer/link-schedule.js`, `scheduleLink`: the running maximum of the chosen job's `eligibleAt`,
      updated when a job is chosen, before any transfer is completed; set as `decidedAt` on a transfer where
      `enteredPageAt` is set. JSDoc.
   2. `services/viewer/playback-readiness.js`, the arrivals loop of `predictPlaybackContinuity`: in place of the times
      of planned arrivals, the set of service keys whose plan a piece has waited for so far, in media order (a plan
      that finishes after 0). Each piece's job carries those keys when its `sourceArrivalAt` is later than 0, else
      none.
   3. Same file, `scheduleProduction`, `trackChain` and `newRun`: note per key the earliest question (design 2.2).
      `trackChain` asks for its job before the wait for `sourceArrivalAt`, and for the next piece, later than 0,
      before the look-ahead of a run fed by packets; `newRun` asks for each candidate, later than 0, before it tests
      the candidate's arrival. Returned as `firstServed.plans`.
   4. Same file, `firstRequiredServicesOf`: `decidedAt` of the last first required fragment bounds the encodings,
      openings, copy, downloads and plans, strictly; the entry goes on bounding `delivery`, and the queue
      `page-processing`. A completion that never comes: infinity for both. No such fragment: 0. JSDoc.
   5. The header comment of `services/viewer/completion-support.js`, which states the released rule.
   6. Docs: `docs/playback-start-forecast.md`, "Joint service observations", is written with this change; check it
      against the code.
   7. Changeset, patch: "The proxy's log now more often says how long the first pieces of picture and sound can take,
      because it no longer waits for observations of work that cannot delay them." Archive this change in the commit.
3. [ ] Review: design 2.3 against the code; the three questions of design 2.2 against every place that reads a job's
       `sourceArrivalAt`; no field of the answer but `firstRequiredServices` changed.
4. [ ] Merge, release, add-on update; AC-6.

## Existing tests whose expectation changes

Found by reading; the scenes marked * were also run on a scratch prototype. Any other test that turns red is reported
to the coordinator, not changed by the implementer.

`test/no-torrent/playback-readiness.test.js`:

1. "a fragment the page holds in full behind one still on the link has that link's delivery named" *: no `encoding`.
2. "an unmeasured fragment still on the link ahead of the last required one ends the list at its entry": no
   `encoding`.
3. "an arrival planned after the last required fragment enters the page and before the one ahead of it is named": not
   named, the link's last choice is at 0.
4. "an arrival planned before the last required fragment's init reaches the page is named": not named, for the same
   reason.
5. "a price that begins before the last required fragment enters the page is named" *: at 1.25x not named; 2.1x is.
6. "the opening that remains of the run that makes the tail is named" *: not named, the run comes to it at 1 s, the
   last choice.
7. "a planned arrival that begins while the page processes the last required fragment is not named" *: named, the
   second track's chain asks for it at 0. The other cases of that loop stay.
8. "an encoder first served at once is named though a later run of its track starts after the completion": no
   `run-open`. Found by reading, not run on the prototype: the first piece is made at 1 s, the last choice, and the
   later run opens no earlier. On 616c355f the forecast gives 1 s for the piece, and with that piece received in full,
   so that it enters the page at 1 s, the released rule does not name the opening either.

`test/no-torrent/completion-support.test.js`:

1. "a price that begins before the last required fragment enters the page leaves no number" *: at 1.25x both
   completions are 4.918 s; 2.1x leaves no number.

## Test plan

### 1. Scope and risk

| Source | Tests |
|---|---|
| `services/viewer/link-schedule.js` (`decidedAt`) | `link-schedule.test.js`, the last block |
| `services/viewer/playback-readiness.js` (the arrivals' plans, `firstServed.plans`, `firstRequiredServicesOf`) | `playback-readiness.test.js`, the block on where the list of services ends |
| `services/viewer/completion-support.js` (comment only) | `completion-support.test.js`: the support over that list |

New: `support/changed-services.js`, the generated inputs of AC-4 and the change of one service in them. Not tested: the
log line and the request's turns (`readiness-completion-support.test.js`, unchanged), torrents, runs, HLS, disk.
Depth: high for the list, since a service left out gives a number nobody observed.

### 2. Levels and commands

Unit, pure functions, the one-file command above. AC-6 is a field check.

### 3. Names the tests fix

`scheduleLink(...).transfers[].decidedAt`, seconds from the snapshot. Nothing else inside the forecast is named.

### 4. Cases

1. AC-1: first pieces made, both encoders at a price; the same beside an opening, a copy, a download and a plan; a
   fragment on the link ahead of a received one, measured and not; a plan while the link chose everything at 0.
2. AC-2: `decidedAt` of two jobs ready at 0, a later choice, a fragment behind its init and one the page took before,
   a gated job. A price before, at and after the last choice; an opening and a copy at it; a download after it. A made
   fragment that waits for its init, at 3.3 s and 3.4 s.
3. AC-3: a plan at 10 s and 1 s; behind another piece's plan; in a new run's stretch, after the snapshot and at it; the
   next piece of a packet run, after the snapshot and at it; a chain that comes to its piece before `D`, the bytes here
   or not, and at `D`.
4. AC-4: 600 inputs of seed 263, each service that is not named changed by the eight factors alone and all together.
   Asserted too: every kind was changed, plans both earlier and later, and of each kind one named service moved a
   completion, so the changes reach the forecast. The page has one rate for every track, so the processing of one track
   is changed only by leaving it uncharged, not by the factors.

### 5. Results on 616c355f

`todo` tests fail for their reason: `decidedAt` is missing, a service is named that begins at `D` or later, or a plan
asked for before `D` is not named. In AC-4 only plans, and the changes of all together that hold one, move a completion.
Passing already and unmarked: the init scene, a price at 2.1x, and the completions of the plans that come early (5.1 s,
5.4 s, 5.11 s).
