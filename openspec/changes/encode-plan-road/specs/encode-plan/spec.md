# encode-plan — delta spec (proxy)

## ADDED Requirements

### Requirement: A start and a move are priced with the road their run will be given

`planEncoders` SHALL take `roadFrom(at)`, the last number the executor's input
would let a run started at `at` reach; absent, it SHALL answer `+Infinity`.
Every fresh encoder and every live run placed away from its head at `at`
SHALL be priced as reaching no number past `road(at)`, where `road(at)` is
`+Infinity` when `roadFrom(at)` is `+Infinity`; `min(max(at, roadFrom(at)),
end of the action's stretch from at)` when `roadFrom(at)` is finite (the
stretch end being `+Infinity` when the stretch has no end); and `at` when
`roadFrom(at)` is not a number. This SHALL hold in the enumeration of
arrangements, in the score with and without each run, in the gap finder's
count of starts placed earlier in the same pass, and for the gap offered to a
run standing on made film. Every `start` and `move` action SHALL carry that
road as `road`.

#### Scenario: Consecutive plans with unchanged inputs keep the runs (AC-2, 2026-12-12)
- **GIVEN** the state logged at 2026-12-12 19:03:27.931 UTC: 877 segments,
  ready #283..#713, the ten zones of the video output's windows at
  19:03:25.723 (`p1:#0..#548` behind, the rest finite), `speedX` 6.68,
  `firstByteWaitSec` 0.45, `killCostSec` 0.07, `refetchSecPerFilmSecond` 0,
  `maxRuns` 3, `segmentSeconds` 4, penalties 3.08 beside 1 and 3.76 beside 2,
  live runs `#714..#714`, `#715..#715`, `#716..#716` (`fixedEnd`, head = from,
  `speedX` 0, 525, 372 and 172 ms old) each claiming its own number, and
  `roadFrom(at) = at`
- **WHEN** the plan is asked again with `now` advanced by 0, 50, 100, 300, 1000
  and 5000 ms
- **THEN** every answer keeps the three runs and holds no `stop` and no `move`
- **AND** with `roadFrom` absent the same state answers a `stop` or a `move`

#### Scenario: Consecutive plans with unchanged inputs keep the runs (AC-2, 2026-12-13)
- **GIVEN** the state logged at 2026-12-13 04:00:00.214 UTC: 877 segments,
  ready #2..#152, the twelve zones of the census log's windows at
  03:59:58.927 (`#0..#1` behind, the rest finite), `speedX` 39.23,
  `firstByteWaitSec` 0.23, `killCostSec` 0.07, `refetchSecPerFilmSecond` 0,
  `maxRuns` 3, `segmentSeconds` 4, penalties 3.08 beside 1 and 3.76 beside 2,
  live runs `#153..#153`, `#154..#154`, `#155..#155` (`fixedEnd`, 234, 178 and
  108 ms old), and `roadFrom(at) = at`
- **WHEN** the plan is asked again with `now` advanced as above
- **THEN** every answer keeps the three runs and holds no `stop` and no `move`

#### Scenario: A closed loop makes the film instead of cycling (AC-2)
- **GIVEN** either logged state with no live run, plans 70 ms apart, every
  `start` made as a one-segment `fixedEnd` run that writes its segment and
  ends `firstByteWaitSec + 4 / speedX` seconds after it starts, and
  `roadFrom(at) = at`
- **WHEN** 16 plans are run
- **THEN** no plan stops or moves a run, and at least one segment is written

#### Scenario: A start is priced to its own stretch
- **GIVEN** a plan where `roadFrom(at)` answers 200 for every `at`, no live
  run, `#0..#1` unmade and wanted, and `#2` ready
- **WHEN** the plan starts a run at #0
- **THEN** the `start` carries `to` 1 and `road` 1

#### Scenario: Packet inputs keep today's price
- **GIVEN** `roadFrom` absent, or answering `+Infinity`
- **WHEN** any plan of the existing `test/no-torrent` plan tests is asked
- **THEN** its actions are the same as before this change

### Requirement: The input admission answers a start's road without preparing anything

`EncodeInputs.roadFrom(output, at)` SHALL answer `+Infinity` when
`readsOriginal(output)` is `false`; otherwise `result.to` of a request of
this output keyed at `at` or `at - 1` whose result is prepared
(`kind: "result"`) and holds `at`; otherwise `at`. It SHALL create no request,
start no preparation, reserve no memory and log nothing.
`EncodeRuns.roadFromAt(address, at)` SHALL answer `+Infinity` when no session
of that address exists or no input admission is wired, and otherwise the
admission's answer for the session `makeRunOrRefusal` would build on, a finite answer
bounded by `InputFailures.boundFor(address, at, answer)`.

#### Scenario: A prepared stretch answers its end
- **GIVEN** an original-input output with a prepared stretch `#154..#160`
  keyed at #154
- **WHEN** `roadFrom(output, 154)` is asked
- **THEN** it answers 160

#### Scenario: A stretch prepared from the keyframe before answers its end
- **GIVEN** a prepared stretch `#153..#160` keyed at #153
- **WHEN** `roadFrom(output, 154)` is asked
- **THEN** it answers 160

#### Scenario: Nothing prepared answers the start itself
- **GIVEN** an original-input output with no prepared stretch at #154 or #153,
  or one still waiting for bytes or memory
- **WHEN** `roadFrom(output, 154)` is asked
- **THEN** it answers 154
- **AND** the requests, `held()`, `wanted()` and the log are as before the call

#### Scenario: Packet inputs are unbounded
- **GIVEN** an output whose last resolved input was a packet input
- **WHEN** `roadFrom(output, 154)` is asked
- **THEN** it answers `+Infinity`

#### Scenario: A failed longer input bounds the road
- **GIVEN** a session at that address whose admission answers 160 for #154,
  and an input failure recorded at #157 that is retried alone
- **WHEN** `roadFromAt(address, 154)` is asked
- **THEN** it answers 156

### Requirement: The orchestrator passes the road and keeps a young run while the plan's inputs stand

`EncodeOrchestrator` SHALL take `roadFrom(address, at)` (absent: `+Infinity`)
and pass `(at) => roadFrom(address, at)` and its own clock (`now`) to
`planEncoders`. With the windows,
the ready count, `maxRuns`, the plan's speed, `firstByteWaitSec` and
`killCostSec` unchanged since a run started, no plan SHALL stop or move that
run before it writes its first segment.

#### Scenario: A run whose first segment comes after the measured start cost (AC-3)
- **GIVEN** an orchestrator with fake runs (`fixedEnd`, `to` = `from`), a
  `roadFrom` answering `at`, windows and a disk coverage that do not change,
  `firstByteWaitSec` 1.09 (the host's measured start cost, issue fact 5), and
  fake runs that write their first segment 1.09 s plus one piece after they
  start
- **WHEN** the plan is run every 70 ms until every started run has written its
  segment
- **THEN** no run is stopped or moved before it writes its segment

#### Scenario: A changed input may stop a young run, and says so
- **GIVEN** the orchestrator of the scenario above with one run started 200 ms
  ago
- **WHEN** the windows change so that nobody wants its number, and the next
  plan stops it
- **THEN** its stop reason ends with `the plan's inputs since it started are
  changed: windows`

### Requirement: The field log shows the priced road and why a young run was stopped

The `encode-plan on <address>: …` line SHALL print each `start` and `move`
as `<type> #<from>..#<to> road #<road>`, or `road end` when the road is
`+Infinity`. A stop or move of a run whose head equals its `from` SHALL append
to its reason `; it wrote nothing in <age>ms, and the plan's inputs since it
started are unchanged`, or `… are changed: <list>` naming each of `windows`,
`ready <a>→<b>`, `maxRuns <a>→<b>`, `speed <a>x→<b>x`, `firstByte <a>s→<b>s`,
`kill <a>s→<b>s` that differs; a run the plan did not start appends `; it
wrote nothing, and the plan did not start it`. The reason reaches the
`encode-run stopped … (0 segment(s))` line.

#### Scenario: The road is printed
- **GIVEN** a plan that starts at #154 with `road` 154 and `to` 876
- **WHEN** the orchestrator logs it
- **THEN** the line holds `start #154..#876 road #154`

#### Scenario: An unchanged basis is said as unchanged
- **GIVEN** a run started by the plan that has written nothing, and a later
  plan with the same windows, ready count, `maxRuns`, speed and costs that
  stops it
- **WHEN** it is stopped
- **THEN** its reason ends with `the plan's inputs since it started are
  unchanged`
