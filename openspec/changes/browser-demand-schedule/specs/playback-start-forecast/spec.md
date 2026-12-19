# playback-start-forecast — delta spec (proxy)

Figures in the scenarios: the link serves 80 bit/s; every transfer is 10 bytes
(80 bits), so it takes 1 s alone on the link; fragments are 10 s of media;
`forwardLimitSeconds` 30 unless stated; the browser's processing is not
measured (it adds nothing and waits for nothing, as in #260). "Ready at t"
means production complete at t seconds from the forecast snapshot; "released at
t" means the page's request is open since t (a negative t is an open request
older than the snapshot). Every `released` request has `receivedBytes` 0
unless stated. Delivery is the end of the transfer on the link.

## ADDED Requirements

### Requirement: The link serves the earliest eligible job

The forecast SHALL schedule every placed transfer (media, init, playlist, probe,
control) on one link. A job's eligibility SHALL be the latest of its
production readiness, its release, the completion of every job it depends on,
and the completion of the previous job of its stream. The link SHALL serve,
whenever it is free, the eligible job with the smallest eligibility (ties:
earlier release, then media order) and SHALL NOT idle while a job is eligible.

#### Scenario: Audio ready at 1 s, video at 10 s (AC-1)
- **GIVEN** an audio fragment ready at 1 s and a video fragment ready at 10 s,
  both released at −2 s, one required track each
- **WHEN** the transfers are scheduled
- **THEN** the audio is delivered at 2 s and the video at 11 s; both are complete
  at 11 s (not 12 s: the unready video does not reserve the link before the
  ready audio)

#### Scenario: Release after production delays the transfer (AC-1)
- **GIVEN** the same fragments, the video request released at 10.5 s
- **THEN** the audio is delivered at 2 s and the video at 11.5 s

#### Scenario: The link never idles with an eligible job (AC-1)
- **GIVEN** any generated set of jobs with releases, readiness and dependencies
- **THEN** no two transfers overlap, none starts before its eligibility, and
  the link has no gap in which a job is eligible

### Requirement: Production-ready work the browser has not released does not reserve the link

A job SHALL NOT be served before its release. A job whose release is not
before the link frees SHALL leave the link to every job that is eligible.

#### Scenario: Produced at 0 s, released at 5 s (AC-2)
- **GIVEN** a video fragment ready at 0 s whose request is released at 5 s (the
  stream's previous fragment is processed at 5 s), and an audio fragment ready
  at 0.5 s, released at −1 s
- **THEN** the audio is delivered at 1.5 s and the video at 6 s (the video does
  not hold the link from 0 s)

#### Scenario: One request open per stream (AC-2)
- **GIVEN** two video fragments ready at 0 s, the first released at −1 s and the
  second after the first is processed, and an audio fragment ready at 0 s,
  released at −1 s
- **THEN** the first video fragment is delivered at 1 s, the audio at 2 s and the
  second video fragment at 3 s; the second never starts before 1 s

### Requirement: A repeated or cancelled request keeps one demand per fragment

The page's report SHALL identify each request by method, path and attempt. A
fragment SHALL have at most one job: its open request. A closed attempt
(`cancelled`, `failed`, `replaced`) SHALL NOT add work and SHALL NOT subtract
the bytes it received from the next attempt. The remaining work of an open
request SHALL be its size less its `receivedBytes`.

#### Scenario: Repeat after a cancel (AC-2)
- **GIVEN** a video fragment of 10 bytes, an open attempt 2 with 0 bytes received
  released at −1 s, and a closed attempt 1 `cancelled` with 5 bytes received
- **THEN** there is one job of 80 bits, delivered at 1 s (not 0.5 s, not 2 s)

#### Scenario: Partly received (AC-2)
- **GIVEN** the open request has 5 bytes received
- **THEN** the job is 40 bits and is delivered at 0.5 s

#### Scenario: Cancelled with no replacement, below the limit (AC-2)
- **GIVEN** the stream is `IDLE`, the page holds 0 s ahead (below the 30 s limit),
  and the only entry for the fragment is a closed `cancelled` attempt
- **THEN** the job is released at 0 s with its full 80 bits and is delivered at 1 s

#### Scenario: Cancelled with no replacement, at the limit (AC-2)
- **GIVEN** the stream is `IDLE` and the page holds 30 s ahead
- **THEN** the fragment is not placed on the link, and the forecast names it as
  `playback-gated-release` future demand with the media second it starts at

#### Scenario: Contradictory captures (AC-2)
- **GIVEN** two open entries with one `id`, or an `id` both open and closed, or
  two open media, init or playlist requests of one method and path
- **THEN** the forecast is unavailable with reason `request-demand-invalid`
- **GIVEN** an open request whose `receivedBytes` exceeds the fragment's size
- **THEN** it is unavailable with reason `request-demand-inconsistent`

#### Scenario: A request of an earlier viewing (AC-2)
- **GIVEN** an open media request whose path carries a `generation` older than the
  viewer's current one
- **THEN** it is competing demand: its remaining bytes occupy the link and it
  is never a required fragment of the current viewing

### Requirement: An unknown release or size is named and never zero

A required job with no release fact SHALL make the forecast unavailable with
`request-release-unavailable` naming the track, the stream state and the
segment. A required quantity with no size SHALL make it unavailable with a
reason naming the quantity. No unknown release or size SHALL be scheduled as
zero. When the page sent no `requestDemand`, or sent `available: false`, the
forecast SHALL be unavailable with `request-demand-unavailable`.

#### Scenario: Loader stopped (AC-4)
- **GIVEN** the video stream is `STOPPED` and no request of it is open
- **THEN** the forecast is unavailable with `request-release-unavailable`
  naming `video` and `STOPPED`; `delaySeconds` is `null`

#### Scenario: No report (AC-4)
- **GIVEN** the viewer has no `requestDemand`
- **THEN** the forecast is unavailable with `request-demand-unavailable`

### Requirement: Init and playlists are jobs with explicit dependencies

The init segment of a track SHALL be a job of that track's stream, ordered
before its first media fragment and released with it. The init's readiness SHALL
follow the output's actual alternative: already readable when retained; when
the run writes it, the run's opening complete; when the output cuts at given
times, production complete of the first published piece. The init and the media
fragment SHALL share the link. A required init of unknown size SHALL make the
forecast unavailable with `init-size-unavailable` naming the alternative and
the time it is readable. A stream waiting for its playlist (`WAITING_LEVEL`)
SHALL depend on the completion of the output's open playlist request; with none
open the forecast SHALL be unavailable with `playlist-release-unavailable`.

#### Scenario: Retained init (AC-3)
- **GIVEN** a retained init, a first fragment ready at 8 s
- **THEN** no init transfer is scheduled and the fragment is delivered at 9 s

#### Scenario: Init written at the run's opening (AC-3)
- **GIVEN** the init is written by the run, its size 10 bytes is known, the run
  opens at 5 s, the first fragment is ready at 8 s, both requests released at −1 s
- **THEN** the init is delivered at 6 s, the fragment at 9 s; the fragment is
  complete at 9 s

#### Scenario: The init does not serialise the fragment (AC-3)
- **GIVEN** a fragment ready at 5 s and an init of 10 bytes readable at 8 s, both
  requests released at −1 s
- **THEN** the fragment is delivered at 6 s and the init at 9 s; the fragment is
  complete at 9 s (not 10 s: the init is not a link predecessor of the fragment)

#### Scenario: Init lifted from the first piece (AC-3)
- **GIVEN** the output cuts at given times, the init's size 10 bytes is known, the
  first fragment is ready at 8 s
- **THEN** the init is readable at 8 s; the init is delivered at 9 s and the
  fragment at 10 s (both share the link, the init first); the fragment is
  complete at 10 s

#### Scenario: Init of unknown size (AC-3)
- **GIVEN** an init that does not exist yet and whose size is not known
- **THEN** the forecast is unavailable with `init-size-unavailable` naming
  `run-open` or `first-piece` and its readable-at time

#### Scenario: Playlist before the first fragment (AC-3)
- **GIVEN** the video stream is `WAITING_LEVEL`, its playlist (10 bytes) open
  since −0.5 s, the first fragment ready at 0 s
- **THEN** the playlist is delivered at 1 s and the fragment, which depends on it,
  at 2 s

#### Scenario: Waiting for a playlist nobody asked for (AC-3)
- **GIVEN** `WAITING_LEVEL` and no open playlist request
- **THEN** the forecast is unavailable with `playlist-release-unavailable`

### Requirement: Probe and control traffic take the same capacity once

An open link probe, control request or other request of the page SHALL be a
competing job on the same link as the media, whichever channel it left on, with
the size its path states (probe) or the bytes of the newest completed request of
the same route (control). A competing request in flight of unknown size SHALL
make the forecast unavailable with `competing-demand-size-unavailable`. Control
and probe requests that are not yet released SHALL NOT be scheduled and SHALL be
named as unmodeled future demand.

#### Scenario: A probe in flight (AC-3)
- **GIVEN** a link probe of 10 bytes open since −1.5 s on the media channel and a
  fragment ready at 0 s released at −1 s
- **THEN** the probe is delivered at 1 s and the fragment at 2 s

#### Scenario: Control on the second channel (AC-3)
- **GIVEN** also a control request on the control channel whose size, 10 bytes,
  is that of the newest completed request of its route, open since −1.2 s
- **THEN** the three share one capacity: probe at 1 s, control at 2 s,
  fragment at 3 s (two channels are not two links)

#### Scenario: Unknown control size (AC-3)
- **GIVEN** an open control request and no completed request of its route
- **THEN** the forecast is unavailable with `competing-demand-size-unavailable`

#### Scenario: Future control is named (AC-3)
- **GIVEN** any report, with or without an open competing request
- **THEN** the result's `demand.unmodeled` names `control-future`, reason
  `release-by-timer-not-reported`

#### Scenario: A completed control answer without a body (AC-3)
- **GIVEN** an open `POST .../net-report` and the newest completed request of
  that route with 0 bytes received
- **THEN** the open request is a competing job of 0 bytes, and the forecast is
  not unavailable for its size

#### Scenario: A fragment that runs past its nominal boundary (AC-1, AC-2)
- **GIVEN** segments `[0,10] [10,20] [20,30]`, the page holding `[0.021,10.021]`
  and an open request for segment 1
- **THEN** segment 1 is the required fragment and is released, not
  `request-release-unavailable` for segment 0

#### Scenario: A playlist served from ffmpeg's file (AC-3)
- **GIVEN** an output whose playlist is not synthetic, required by a stream
- **THEN** its size is unknown and the forecast is unavailable with
  `playlist-release-unavailable`, never a 0-byte playlist

#### Scenario: A dropped report is logged (AC-2)
- **GIVEN** a report whose `requestDemand` is malformed, after a valid one
- **THEN** one line `request demand ... dropped reason=invalid` is logged, and
  the next malformed report logs nothing more

### Requirement: Near and tail are one schedule where a release fact justifies it

The tail SHALL be placed on the same schedule as per-stream jobs for the media
before `position + forwardLimitSeconds`; each SHALL be chained after its own
stream's last near job, not after the latest near job of any stream. The tail at
or beyond that second SHALL NOT be merged: it keeps the fluid bound after the
schedule's last delivery and SHALL be named as playback-gated future demand.
With no `forwardLimitSeconds` the whole tail SHALL be named and not merged.

#### Scenario: Audio tail does not wait for video's near fragments (AC-4)
- **GIVEN** a near audio fragment ready at 0 s, a near video fragment ready at
  10 s, a tail of 20 bytes per stream, produced, and a forward limit that covers
  the whole tail
- **THEN** audio near 1 s, audio tail 3 s, video near 11 s, video tail 13 s; the
  forecast is complete at 13 s (the single tail bundle after the latest near
  delivery would give 15 s)

#### Scenario: The limit ends at the near window (AC-4)
- **GIVEN** `forwardLimitSeconds` equals the look-ahead
- **THEN** no tail job is merged, `demand.tail.gatedFromSeconds` is the position
  plus the look-ahead, and the tail delay is the existing fluid bound

#### Scenario: The limit reaches past the near window (AC-4)
- **GIVEN** `forwardLimitSeconds` is 300 and the look-ahead is 120
- **THEN** the tail media before position + 300 is merged
  (`demand.tail.mergedUntilSeconds` = position + 300) and the rest is gated

#### Scenario: Order across windows is the stream's chain (AC-4)
- **GIVEN** any stream with near and tail jobs
- **THEN** each job starts no earlier than the previous job of that stream is
  complete, across the near and tail boundary

### Requirement: The forecast says what demand it used

The forecast result SHALL carry `demand`: the number of jobs per release class,
the init alternative and size per track, the playback-gated future demand with
its media second, what is unmodeled and why, the tail merge edge, the sizes of
the page's lists and what the page cut, for each track the fragment taken as the
stream's next with who named it and the held test's reading, and the identical
open requests. The readiness log line SHALL carry it and SHALL be rewritten when
the demand changes. `Viewer` SHALL log each request's first appearance and its
outcome once, and the closed records of the first used report of an epoch.

#### Scenario: Demand in the readiness line (AC-4)
- **GIVEN** a forecast with one released and one gated job
- **THEN** the log line's `demand.jobs` counts one `released` and one `gated`

#### Scenario: Edges logged once (AC-4)
- **GIVEN** two reports with the same open request
- **THEN** one `opened` line; the next report with the request in `closed`
  `cancelled` gives one `closed` line

### Requirement: The page's loader names the fragment a stream loads

The fragment a stream is loading SHALL be the one the page names: the index of
its open media request of the current viewing, else the `sn` of a stream that is
`FRAG_LOADING`, `PARSING` or `PARSED`. The forecast's held test SHALL name the
fragment only for a stream the page names none for. A fragment the page names
SHALL be pending whatever the held test says, and the stream's fragments below it
SHALL be held: no job, their served ranges counted as on the page, except a piece
ending within the player's seek tolerance of the position, which stays priced. A
passed piece whose served end lies after the position SHALL count as held only when
the page's ranges hold part of it; otherwise the forecast SHALL be unavailable with
`request-release-unavailable`, detail `loader-ahead-of-page`. A fragment the page
names that the playlist does not list, or that the forecast does not place (behind
the near window), SHALL give `request-release-unavailable`,
detail `loader-fragment-unknown`.
Competing jobs SHALL start in the order of their reported release time. When the open request and the stream's `sn` name different
fragments the forecast SHALL be unavailable with `request-release-unavailable`,
detail `loader-disagrees`, naming both.

#### Scenario: The loader is one fragment ahead of the held test (AC-6)
- **GIVEN** one required video track with fragments 0, 1 and 2, each 10 bytes and
  produced; the held test counts fragment 0 as not held (the page's range ends 0.1 s
  short of its served end); the stream is `FRAG_LOADING` with `sn` 1 and has an
  open request for fragment 1 released at −0.5 s with 0 bytes received
- **THEN** fragment 1 is the required fragment, named by the page; fragment 0 is not
  scheduled; fragment 1 is delivered at 1 s and fragment 2, chained after it, at 2 s
  (not `request-release-unavailable` for fragment 0); `demand.required` has `index` 1,
  `source` `page`, `heldTestIndex` 0 and `heldShortBySeconds` 0.1

#### Scenario: The page's range ends short of a passed fragment (AC-6)
- **GIVEN** fragment 0 served over 0-10 s and fragment 1 over 10-20 s; the page's
  range is 0-9.896 s (0.104 s short); the stream is `FRAG_LOADING` with `sn` 1 and an
  open request for it released at −0.5 s
- **THEN** the forecast is not `media-continuity-unavailable`: fragment 0's served
  range counts as on the page, fragment 1 is the one job, and the start is priced

#### Scenario: The loader is ahead of what the page holds (AC-6)
- **GIVEN** four fragments of 10 s, position 0, the page's range 0-10 s, and the
  stream `FRAG_LOADING` (or `PARSED`) with `sn` 3 and no open request
- **THEN** the forecast is unavailable with `request-release-unavailable`, detail
  `loader-ahead-of-page`, naming segment 1; it is not ready

#### Scenario: The page names a fragment the playlist does not list (AC-6)
- **GIVEN** an open request for a segment index the playlist lacks, or an `sn` of
  9007199254740991, or an `sn` naming a piece behind the near window
- **THEN** the forecast is unavailable with `request-release-unavailable`, detail
  `loader-fragment-unknown` with the `segment`; nothing throws

#### Scenario: A named fragment is pending though the held test says held (AC-6)
- **GIVEN** fragment 1 lies inside the page's ranges, the stream is `FRAG_LOADING`
  with `sn` 1 and an open request for it with 5 bytes received
- **THEN** the job is 40 bits and is delivered at 0.5 s (it is not dropped as held)

#### Scenario: The loader has received the fragment (AC-6)
- **GIVEN** the stream is `PARSED` with `sn` 1 and no open request
- **THEN** fragment 1 has no link work (`completed`) and fragment 2 is delivered at 1 s

#### Scenario: Loading with no open request (AC-6)
- **GIVEN** the stream is `FRAG_LOADING` with `sn` 1, `releasedAgeMs` 500 and no open
  media request
- **THEN** fragment 1 is released at −0.5 s and is delivered at 1 s

#### Scenario: The page contradicts itself (AC-6)
- **GIVEN** the stream is `FRAG_LOADING` with `sn` 2 and the open media request is
  for fragment 1
- **THEN** the forecast is unavailable with `request-release-unavailable`, detail
  `loader-disagrees`, `pageSn` 2 and `openIndex` 1; neither is chosen

#### Scenario: A stream the page names nothing for (AC-6)
- **GIVEN** the stream is `IDLE`, the page holds 0 s ahead (below the 30 s limit) and
  the held test names fragment 1
- **THEN** fragment 1 is released at 0 s and delivered at 1 s, and `demand.required`
  says `source` `held-test`

### Requirement: A cut of the page's history is not an invalidity

The page SHALL state what it left out per list (`cut.open`, `cut.closed`,
`cut.identity`). A cut of `open` or of the identity map SHALL make the forecast
unavailable with `request-demand-invalid`, detail `open-cut` or `identity-cut`.
A cut of `closed` SHALL NOT; it SHALL be named in `demand.report` and, where a
size was to come from a `closed` record that is missing, in the reason that names
the size. A report with no `cut` SHALL be dropped as malformed.

#### Scenario: A closed cut is not an invalidity (AC-5)
- **GIVEN** the audio-at-1 s, video-at-10 s case of AC-1 and `cut` of
  `{ open: 0, closed: 26, identity: false }`
- **THEN** the audio is delivered at 2 s and the video at 11 s, and `demand.report.cut.closed`
  is 26

#### Scenario: An open cut is invalid (AC-5)
- **GIVEN** `cut.open` 1 with 64 entries in `open`
- **THEN** the forecast is unavailable with `request-demand-invalid`, detail `open-cut`,
  `entries` 64 and `cut` 1

#### Scenario: An identity cut is invalid (AC-5)
- **GIVEN** `cut.identity` true
- **THEN** the forecast is unavailable with `request-demand-invalid`, detail `identity-cut`

#### Scenario: A size lost to the cut is named (AC-5)
- **GIVEN** an open control request, no completed request of its route in `closed`,
  and `cut.closed` 26
- **THEN** the forecast is unavailable with `competing-demand-size-unavailable`,
  naming `closedCut` 26

#### Scenario: A report with the earlier flag only (AC-5)
- **GIVEN** a report with `truncated` and no `cut`
- **THEN** `Viewer` drops it and logs `dropped reason=invalid` once

### Requirement: Identical control requests in flight together are two requests

Two open requests of one method and path of kind control, probe or other SHALL
each be a competing job with its own release and received bytes, each of the size
of the newest completed request of the route, and SHALL be named in the result.
Two open media, init or playlist requests of one method and path SHALL remain
invalid.

#### Scenario: Two progress polls in flight (AC-7)
- **GIVEN** a fragment ready at 0 s released at −1 s, and two open
  `GET …/progress?generation=1` of 10 bytes each (the newest completed size of the
  route), `#1` released at −1.2 s and `#2` at −0.7 s
- **THEN** the capture is valid; poll `#1` is delivered at 1 s, the fragment at 2 s
  and poll `#2` at 3 s; `demand.overlap` names the route with 2 open

#### Scenario: Two media requests of one path (AC-7)
- **GIVEN** two open `GET` requests of one segment path
- **THEN** the forecast is unavailable with `request-demand-invalid`, detail `open-route-twice`

### Requirement: The first report's closed records are logged

`Viewer` SHALL log each `closed` record of the first used report of an epoch once,
each line ending with `closedAgeMs`, from a memory of logged ids that clearing the
stored report does not reset; later reports log only ids new to the memory.

#### Scenario: First report of an epoch (AC-8)
- **GIVEN** the first used report of an epoch with 3 closed records
- **THEN** 3 `closed` lines, each with `outcome`, `bytes` and `closedAgeMs`; the next
  report that repeats them logs none

#### Scenario: Dropped and resumed (AC-8)
- **GIVEN** a report dropped as malformed between two used reports of one epoch
- **THEN** the second logs only the ids the first did not

#### Scenario: A new epoch (AC-8)
- **GIVEN** a report of a new epoch
- **THEN** its closed records are logged as a first report's

### Requirement: A source's arrivals are indexed in place, never rebuilt per piece

The forecast SHALL keep, for each source, one list of its future arrivals
sorted by start then end, each entry carrying `maximumEnd`, the largest end
among it and the entries before it. A range added to the list, whether by the
near window or by the tail, SHALL be put at the place of its sort order (after
every entry of the same start and end) and SHALL repair `maximumEnd` only of
the entries after it that it raises; the list SHALL NOT be copied, filtered or
sorted again for it. A range whose `finish` is not above 0 SHALL be left out,
as `indexedArrivals` leaves it. The list after any sequence of additions SHALL
equal `indexedArrivals` of every range added, entry by entry, and every
`latestArrival` of it SHALL give the same finish and the same `plan.finish`.
The number of whole-list sorts of a forecast SHALL NOT depend on the number of
unique tail pieces. The cost of the forecast SHALL stay in the field line
`readiness parts … start forecast <n>ms` and in the minute line
`start forecasts in …: … longest <n>ms`.

#### Scenario: Equal to the whole rebuild on generated additions (AC-9)
- **GIVEN** generated lists of initial arrivals (with and without `planned`,
  some with `finish` 0) and generated additions in any order, overlapping,
  nested, of equal start, of equal start and end, and with an end beyond every
  later entry
- **WHEN** each addition is made with `withArrival(arrivals, range)` and, apart,
  the whole list is indexed with `indexedArrivals`
- **THEN** after every addition the two lists are equal entry by entry
  (`start`, `end`, `begin`, `finish`, `planned`, `maximumEnd`, order), and
  `latestArrival` of both for generated intervals gives the same finish and the
  same `plan.finish`

#### Scenario: A range of finish 0 is left out (AC-9)
- **GIVEN** an addition whose `finish` is 0 or negative
- **THEN** the list is unchanged

#### Scenario: A forecast with planned arrivals above the tail is unchanged (AC-9)
- **GIVEN** a source with planned arrivals at addresses above every tail piece
  and tail pieces whose deadlines order them in a different address order
  (two tracks reading one source), the forecast of the code before this
  change recorded as expected values
- **THEN** `predictPlaybackReadiness` gives the same verdict, the same times
  and the same log fields, deep equal, as the recorded ones

#### Scenario: Whole-list sorts do not grow with the tail (AC-10)
- **GIVEN** `Array.prototype.sort` replaced for the test by a counter that
  counts the sorts of arrays whose entries have `finish`, and one source with
  planned arrivals above its tail pieces
- **WHEN** the forecast is made with 0 unique tail pieces, with N, and with 2N
- **THEN** the three counts are equal (the whole lists are sorted once each
  when indexed, none per piece); before this change the count grew with N

#### Scenario: Cost is in the field line (AC-11)
- **GIVEN** `ViewerRequests` with a recording logger and a fake forecast
- **WHEN** a readiness forecast is made
- **THEN** one `readiness parts <session>` line is logged and it contains
  `start forecast <integer>ms`; `ForecastDiagnostics.note` logs the minute line
  with `longest <integer>ms` once a minute has passed
