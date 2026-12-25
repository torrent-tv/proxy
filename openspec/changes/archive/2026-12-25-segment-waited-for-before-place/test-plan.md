# Test plan

## Scope and risk

1. In scope: the hold (`services/server/transcode-session-files.js`, `services/server/SegmentServing.js`), the viewer
   (`services/viewer/Viewer.js`) and the count of viewers (`services/viewer/PriorityOrchestrator.js`), checked together by
   `test/no-torrent/segment-waited-for-before-place.test.js` (new). High risk: a wait that outlives its request and keeps encoders behind
   the viewer; a request that steers the plan where it must not; a request freed by the very seek it belongs to.
2. Neighbours that must keep passing unchanged: `priority-map-per-output.test.js`, `priority-map-built-from.test.js`,
   `segment-hold-supersede.test.js`, `seek-frees-the-viewers-requests.test.js`, `encode-plan-viewers.test.js`,
   `two-viewers-one-picture.test.js`, `orchestrator-wired.test.js`.
3. Out of scope: `Timeline.inSegments` and `PriorityMap`, which do not change; where the plan places an encoder on given ranks
   (`encode-plan-viewers.test.js`).
4. Nothing here starts a torrent: no source is read, the pieces are files the test writes, and no encoder is started.

The film: a picture of 400 segments, #0 to #103 at multiples of 7.5 s and #104 at 779.947 s, and a soundtrack in a file of its own, in
segments of 4.8 s. The wiring is the production one, from `waitForSessionFile` or the segment route to the plan; only `reconcile` of the
encode orchestrator, the last step of the plan, does nothing. The checks read the ranks of the output's segments, and the seconds the
viewers are counted from in the map of the output and in the map of the file. "Place" below is the viewer's place in both. No check asks
for a plan after a hold begins or ends, so each shows that the hold did.

## Levels and runners

Integration, one command:

```sh
node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/segment-waited-for-before-place.test.js
```

End to end, on Home Assistant only: a seek to 780 s in Drifters episode 11 plays; the log has the line of the viewer counted from #103.
Exit: `npm test`, in CI.

## Cases that fail before the change (`todo: 'AC10'`)

| Scenario | Case | Expected | Today |
|---|---|---|---|
| A place just after a boundary | 780 s, #103 asked for | #103 has the highest rank, none after it ranks above one before it | #103 has rank 1 |
| The same | the same | counted from 772 s; `positionSeconds` is 780 | 780 |
| The same, boundary values | 779.947 s and #103; 784 s and #103; 779.9 s and #102; 8 s and #0; the last segment and #398 | counted from the start of the segment asked for | the place |
| The same | the live table corrected after the playlist: by it 780 s is in #103, from 774 s | counted from 772 s | 780 |
| The same | a paused viewer | counted from 772 s | 780 |
| The request comes before the seek | #103 asked for at 100 s, then the seek; the same through the route, stated in the viewing the seek announces | held, counted from 772 s | superseded |
| The wait ends | the request is cancelled, served, failed, given to another output, ended by an error, closed by the page | 772 s while held, the place after | 780 while held |
| The same | a seek to 1200 s | superseded, the place | 780 while held |
| The same | a seek to 785 s in a new viewing, the request stated in the one before | the place | 780 while held |
| The same | the viewer plays on into #105 | the place | 780 while in #104 |
| The same | two requests for #103, ended one after the other | 772 s until the second ends | 780 |
| The same | the viewer leaves the film, or the picture alone, and comes back | nobody, then the place | 780 while held |
| Requests ahead of the place | #103, then #104 to #106 held too; #103 cancelled | 772 s, then the place | 780 |
| Another viewer and another output | two viewers at 780 s, one waits for #103 | picture 772 and 780; the sound and its file 780 | picture 780 |
| The same | the sound's #161, the place in its #162 | sound and its file 772, picture 780 | sound 780 |
| The log names the wait | two plans and a wake in one hold, then a second hold | one line a hold: viewer, output, both segments, place | no line |

## Cases that pass before the change (not marked)

1. The ranks are those of the place with a request for: #0 and #352 with the place in #354; the segment of the place, also just before
   its end; #105 to #108 with the place in #104; #0 and the init segment with the place in #0.
2. The same with #103 asked for in an earlier viewing, and by a request that names no viewer.
3. #102 asked for before the seek to 780 s is superseded by it.

## Cases added after the change (not marked, each shown to fail by a mutant)

| Case | Expected | Mutant it fails for |
|---|---|---|
| #103 asked for in viewing 1 at 100 s, then the seek to 780 s in viewing 2 | superseded, the place | the segment before the place is wanted for every viewing |
| #103 asked for by a request that names no viewer, then the seek to 780 s | superseded | a request with no viewer record is wanted for the segment before the place |
| A paused viewer beside one who plays at 2000 s, everything but #103 made | deferred before the wait; during it not deferred, the priority of the viewer who plays, #103 ranked highest | the urgent film counts as ready while the segment is waited for |
| An opening, #103 asked for and then cancelled | `from` 772 and `firstSegmentIndex` 103, current while held; then not current, and the next demand is from 780 in #104 | `from`, `firstSegmentIndex` or the currency check read the place alone |
| The page's warm-up asks for #103 | the place | a warm-up's request is kept in the viewer |
| #103 asked for in viewing 2 while the viewer is in viewing 1 | the place | a viewing not announced yet counts as the current one |
| #103 asked for with no viewing stated, then a seek in viewing 2 | held, counted from 772 s | a request that names no viewing is taken as viewing 0 |
| A seek while #103 is held, before the request is looked at again | the viewer waits for nothing | the seek does not drop the waits |
| #105 asked for and cancelled, then the viewer plays into #106 | the place | an ended request the viewer was never counted from stays kept |
| The place at 8 s, the picture's #0 asked for | the picture from 0, the sound from 8 s | a wait counts for another output's segment of the same number |
| #104, the segment of the place, asked for | no line of being counted from | the line is written without a wait |
| #105 asked for and cancelled; #103 asked for, looked at again, cancelled | the plan asked for 0, 1, 1 and 2 times | a plan asked for by another hold, by another look or by an ended request never counted |
| The init segment asked for with the place in #0 | no plan asked for | a playlist or init segment is kept as a segment |

The paused case replaces the segment store's `isClosed`, and the opening case `ViewerPlaybackState.openingFor`; the opening demand is read from
the maps published through `setPriorityMap`.

## A place at the end of the film (`todo: 'AC10'`)

A film of 1420 s: the picture #0 to #141 of 10 s, the sound #0 to #283 of 5 s. Each case seeks and asks for no plan.

| Case | Expected | Today |
|---|---|---|
| A seek to 1420 s, with no request held and with #141 asked for | the picture and its file from 1410 s, the sound and its file from 1415 s, #141 ranked highest and above #0 | nobody counted |
| A seek to 1500 s | the same | nobody counted |
| A film of 1420.5 s, the last segments running on to its end, and a seek there | 1410 s and 1415 s | 1420 s |
| The live table moves #141 to 1409 s after the playlist | 1410 s | nobody counted |
| #140 asked for with the place at 1420 s | the picture from 1400 s, #140 ranked highest; the sound from 1415 s | nobody counted |
| A sound that ends at 1400 s, a seek to 1405 s | the sound from 1395 s, the picture from the place | the sound from the place |
| A picture that ends at 1400 s, a seek to 1405 s | the picture from 1390 s, the sound from the place | the picture from the place |

Passing before the change (not marked): a seek to 1419.5 s is counted from the place; an output whose grid is not known yet, at 700 s, is
counted from the place.

Added by the mutation pass (not marked):

| Case | Expected | Mutant it fails for |
|---|---|---|
| An output with no grid, and one with a single boundary, at 700 s | counted from the place | a missing grid is read, or a grid without a segment counts from its only boundary |
| A paused viewer on an output whose grid is not known, the urgent film ready | deferred | such a count is taken as a wait |
| An output of one segment, at 700 s | counted from 0 | a grid of one segment is taken as no grid |
| An opening on an output whose grid is not known | `from` 700, no first segment | #0 is named as the first segment |
| Each request that ranks nothing, with the plan made again | the place | the search for the segment of the place starts past #0 |

The first two cases count with a `PriorityOrchestrator` of their own over the real viewers and output.

## Not covered

1. A request that ends because its output is disposed: the maps of that output go with it.
2. A request that states no viewing, held across a seek inside the segment of its place: nothing tells which viewing it is of.
3. The route of a quality step and of a soundtrack: both hold through the same `serveSessionFile`.
