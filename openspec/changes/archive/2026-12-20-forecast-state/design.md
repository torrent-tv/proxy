# Design: the state of the start forecast

## Principle

A state machine with one owner (`../AGENTS.md`, "Engineering judgement"; proxy `AGENTS.md`, "One owner
per fact"). Two cross-request facts of one live viewing, which `ViewerPlaybackState` already owns beside
its other facts (`services/viewer/ViewerPlaybackState.js:1-5`, keyed by viewer, then by output): "a start
forecast run is in progress for this viewer's output and action", and "the last forecast for it, and what
it is true of". Three states, one record per viewer and output:

```
idle -> running -> finished (a result kept) -> running -> ...
```

The owner's words: the proxy keeps the finished result, serves it to later requests while it is true, and
computes again only when it is stale; while a run is in progress it tells the asking page to wait.

## Facts the design rests on

1. The route answers `409` for a superseded action, `404` for none, else `200` with the object
   `getSessionProgress` returns (`routes/api/transcode-sessions/progress/get.js:24-47`). Everything in it except
   `playbackReadiness` is cheap and states the session, not the forecast: `state`, `processedSeconds`,
   `inputBytes`, `warmup*`, `outputMbps`, `servingVerdict` (`ViewerRequests.js:855` on; the forecast at `:851`).
2. A run is `#playbackReadinessFor` (`:947`). Order: report read once (`:959`); shared measurements
   (`:966`); the report's link sample added (`:978`); per output `getSourceStats` awaited (`:1036`), the source
   rate readings added after it (`:1071`), `observedStreamMbps` awaited (`:1104`); the `input` built
   (`:1194-1226`); the one synchronous `predict` (`:1234`); `readiness parts` logged (`:1240`);
   `withSubtitleReadiness` (`:1243`); the snapshot marks and `inputCaptures` set (`:1245-1262`); the
   `playback readiness` line logged only when the reason, the unavailable input, the browser evidence or the
   request demand changed (`:1322`); `#sayHolding` and `noteViewerWaiting` (`:1364-1368`). After each await the
   run stops when it no longer owns the progress, its generation is replaced or the output is gone
   (`:1002`, `:1041`, `:1105`, `:1169`) and returns null.
3. The awaits are the only places another request runs during a run: the forecast is synchronous, and the
   main thread serves nothing while it runs. `getSourceStats` crosses to the torrent thread
   (`services/server/torrent-pool-ports.js:68-82`: a failure is caught and gives null;
   `services/torrent/worker/channel.js:104-109`: closing the worker rejects every pending call; no
   per-call time limit).
4. Browser readings do not travel with the progress request. The page posts them to
   `POST /api/transcode-sessions/:id/net-report`; `Viewer.report` assigns a new `netReport` object
   (`services/viewer/Viewer.js:740`, `:793`) and `linkReading()` returns it (`:886`).
5. What a run says outside its answer is "last said" with no clock: `noteViewerWaiting`
   (`services/encode/EncodeOrchestrator.js:684`), `notePlaybackStorageDemand` (`ViewerRequests.js:1236`;
   `services/storage/PlaybackStorageDemand.js`) and `noteForecast` (a counter). A request that calls no
   forecast leaves them as the last run said them.
6. Lifecycle hooks already reach the state: `viewerDeparted`, `outputViewerDeparted`, `outputDisposed`
   call `forgetViewer`, `forgetViewerOutput`, `forgetOutput` (`ViewerRequests.js:281-301`).

## When the forecast runs: the phases of a viewing

Owner decision, 2026-12-20, verbatim: «дорогого расчета в процессе быть НЕ ДОЛЖНО. лишних зарпосов в процессе быть
НЕ ДОЛЖНО.» and «Это все в скоупе текущей задачи». A viewer who is playing, or who has paused, does not read the
start forecast; the page reads it only while it waits (below). Today it is computed for every progress request
(`ViewerRequests.js:851`).

### The principle

The phases of a viewing are a state machine whose state is the **viewer's own statement** about itself, taken
as it states it: «a statement about somebody else's machine is theirs to make» (`services/viewer/Viewer.js:426-433`).
The proxy already holds it. The page reports, every `REPORT_INTERVAL_MS` and at once on a change
(`public/domain/net-report.js:31`; `reportNow()` on `pause`, `playing`, `ended`, `waiting`, `loading.js:764`), two
booleans taken from the element: `playing` (the picture advances) and `waiting` (it does not, and the viewer has
not stopped it: a cold open, a seek landing, a stall; `viewerIsWaiting`, `torrent-session.js:1810`). `Viewer.report`
stores them (`Viewer.js:812-825`: `playing`, `waiting`, `pausedAt`). Three phases follow, and the viewer's own
comment names them (`Viewer.js:411-417`):

| Phase | `playing` | `waiting` | The page's loops that read progress | Forecast |
|---|---|---|---|---|
| waiting (start, seek landing, stall) | false | true | start wait (`loading.js:5549`), the `waitForHlsPlaylist` poll (`torrent-session.js:1457`), seek hold (`:1326`), buffering poll (`#showBuffering`, `:1109`, every 1.5 s) | **needed** |
| playing | true | false | none | not needed |
| paused (by the viewer, or ended) | false | false | none | not needed |

Unknown is a fourth state and is treated as waiting: a viewer that has not yet stated its phase in the current
viewing (the constructor starts `waiting = true`, `Viewer.js:438`; a report made in an earlier viewing is dropped by
`Viewer.report`'s `stale` branch before it sets the phase, `:644`, `:781-787`). The proxy therefore keeps the
generation of the report that last set the phase: `Viewer.phaseGeneration`, set in the non-stale branch beside
`playing` and `waiting`, and
`forecastNeeded(generation) = waiting === true || phaseGeneration !== generation`
(`generation` is the request's, `ViewerRequests.js:822`; a page that states none is taken as current, as
`isOfAnEarlierViewing` does, `:840`).

Transitions, each an event and not a timer:

| Transition | Event | Effect |
|---|---|---|
| arrival, start | the viewer is created (`waiting = true`) | forecast needed |
| seek, new viewing | `Assignments.generation` rises (`statedGeneration`); the page's first report of the new generation states the phase | needed until the first report of the new generation says `playing` (an old-phase report cannot end it) |
| stall during playback | `waiting` event on the element; the page reports at once (`loading.js:764`) | needed: the page shows the spinner and polls progress for the overlay's estimate (`#showBuffering`; `waiting.js` reads `playbackReadiness.operations`) |
| playback resumes, or the viewer pauses | `playing` or `pause` event; reported at once | not needed |
| quality change | the page switches level (`#onHlsLevelSwitched`, `loading.js:6272`; reports at once); no phase change | not needed unless the switch stalls (then a stall) |
| reconnect, second connection | the page's liveness probe, once (`loading.js:4948`, `:5116`) | answered by the cheap fields; the page reads only that the session exists |

A stall needs the forecast: the page's waiting overlay is built from it (`PROXY_EVENTS.MEASURED`, `loading.js:1157`),
and the product rule says the overlay shows how long the wait takes (`../AGENTS.md`, "Product rules"). So the rule
gives it one.

The phase the proxy holds can be one report old (at most the page's reporting interval, when the page's event
report is lost). A request that arrives in that gap and finds `playing` gets the answer below, which the page reads
as "wait" and asks again; the next request, after the report, is computed. No time is added for it.

### What a request does outside the waiting phase

`getSessionProgress` keeps what is cheap and synchronous and does not run `#playbackReadinessFor`. Read from the
code (`ViewerRequests.js:806-950`, `:947-1380`), the work of a request, by whether it is needed outside waiting:

| Work | Where | Outside waiting |
|---|---|---|
| `outputs.touch` of the named and the active session (`:814`, `:820`) | `OutputCatalog.touch` sets `lastAccessedAt` | kept: one assignment. Finding: no production code reads `lastAccessedAt` or `expiredBefore` (`grep` finds only tests and the catalog); expiry is decided by `outputNeeded` and `OutputRetention` (`OutputLifecycle.js:134-146`, `wire-outputs.js:520`). Removing the touch is a separate cleanup, not part of this change |
| `activeOutputFor`, the ownership checks, `servingVerdictOf`, `standingAskFor`, `minimumBufferSecondsFor` and the other cheap fields of the answer (`:855-940`) | in-memory reads | kept: these are the fields the old page's keepalive and the reconnect probe read |
| `observedStreamMbps` (`:847`) | reads recent segments, no await inside | skipped; `outputMbps` is `null` in the answer (the page reads it only in the waiting overlay) |
| `getSourceStats` per source (`:1036`), source and link readings added to `measurement` (`:978`, `:1071`) | torrent-thread call and `ViewerPlaybackState` | skipped: `measurement` has no reader but the forecast (`grep viewerPlaybackState` in `services/`) |
| `predict` (`:1234`) and `notePlaybackStorageDemand` (`:1236`), `noteForecast` | the forecast | skipped |
| `observeWait` P14 `begin`/`end` (`:950`), `#sayHolding`, the `playback readiness` and `readiness parts` lines | traces and logs | skipped |
| `noteViewerWaiting(consumerId, holding)` (`:1368`) | `EncodeOrchestrator.noteViewerWaiting` keeps the last said value per viewer with no clock (`:684-693`) | **cleared once, at the transition out of waiting** (below): else the last value of the wait stays for the whole playback |
| the stored result and the run (this change's state) | `ViewerPlaybackState.forecasts` | the kept result is dropped at the same transition |

At the transition out of waiting (the report that states `playing`, or a pause, after a waiting phase; the place is
`viewers.report` through `report-intake.js:45`, which compares the phase before and after) the proxy does, once:
`noteViewerWaiting(viewer, null)`, drop the viewer's kept results (`forgetViewerOutput`-style, for the forecast state only),
and the storage step below.

The answer outside waiting: the cheap fields, `outputMbps: null`, and `playbackReadiness` equal to
`{ version: 1, ready: false, delaySeconds: null, bufferedSeconds: null, reserveSeconds: null, neededSeconds: null,
reason: "viewer-not-waiting", preparedSegments: null, bufferedAtStartSeconds: null, subtitles }`, built by the same
small function as `forecast-running` (`services/server/forecast-stub.js`). It is
a `wait` to the page and never authorises playback, as `forecast-running` does.

### `cushionBytes` and the storage demand

Facts. `cushionBytes` is the stock the forecast says the START has to hold (`playback-readiness.js:1076-1087`:
«THE STOCK THE START ASKS FOR HAS TO FIT»; it returns `cushion-exceeds-storage` when it does not). The only writers
are `notePlaybackStorageDemand` at `ViewerRequests.js:1236` and `release` at `OutputLifecycle.js:435` (viewer
leaves). The readers are `PlaybackStorageDemand.bytes()`, which is the `wanted` and `required` of the budget's claimant
"playback stock" (`services/storage/wire.js:183-190`, `held: () => 0`) and `bytesExcept(outputKey)`, which sets
`sourceStorageBytes` of another output's forecast (`wire-outputs.js:599-604`). The commit that made it says «Active
playback also reserves its forecasted source stock here; that is a requirement, not a store holding bytes yet»
(`6fb40656`). `docs/storage-architecture.md` does not mention it.

Measurement. In the copied logs, for a viewer who stays playing, the value that the forecast of the progress requests
made during playback (about 30 s apart in these logs) keeps writing grows with the position, to 13 to 30 times the start's value. `ttv-260-ac12-frankenstein-mkv-proxy.log`:
12,545,697 at position 0 (09:35:08), 12,545,697 at 16.7 s, 188,706,465 at 46.7 s, 356,478,625 at 76.7 s (09:36:28).
`ttv-260-ac12-rerun-frankenstein-mkv-proxy.log`: 12,545,697 at 0 and 17.2 s, 163,540,641 at 47.2 s.
`ttv-260-ac12-frankenstein-avi-proxy.log`: 22,560,768 at 0, 177,750,016 at 24.1 s, 337,133,568 at 54.1 s.
Which of the two figures the budget should
reserve during playback is not stated anywhere in the code or the documents, so the plan cannot derive it.

With no forecast in playback the value is no longer rewritten. **Owner decision, 2026-12-20 (rule 1, final):** the last value
the waiting phase wrote stays until the viewer or output leaves (`release`, as now) or a new waiting phase writes another; nothing
is updated during playback or pause. Reason given by the owner: nothing requires the update. Verified anchors: the reserve serves
the start decision (`playback-readiness.js:1067-1075`, «THE STOCK THE START ASKS FOR HAS TO FIT»), and while the viewer watches it
keeps the room from other outputs (`wire-outputs.js:599-604`: `sourceStorageBytes` is the budget's disk capacity minus
`bytesExcept(outputKey)`).

### No figure of the proxy's room leaves the proxy

Owner, 2026-12-20, verbatim: «на клиенте или сревере вообще не должно быть информации про свободное место на диске прокси»,
«под запасом я имею ввиду свободное место на прокси», «Убедись что информация о запасе не предается с прокси». In scope of this change.

What the proxy sends to the page and to the server, with the figures of its room found (each read in code, 2026-12-20). "Room" is what the
proxy may keep pieces in under its limits, minus what other viewers' starts require (`sourceStorageBytes`, `wire-outputs.js:599-604`:
`machineBudget.storageBytes()` minus `playbackStorageDemand.bytesExcept(outputKey)`), not the disk's free space:

| Outgoing | Anchor | Disk figure |
|---|---|---|
| progress answer, `playbackReadiness` | `ViewerRequests.js:851-895` puts the whole forecast in the answer; `playback-readiness.js:1083-1086` adds `storageBytes` (= disk room for pieces minus other viewers' reserves, `wire-outputs.js:599-604`) and `cushionBytes` to the `cushion-exceeds-storage` result; `cushionBytes` (`:1078-1081`, `:1099`) and `tail` (`:1063`, `:1136`) are also on a normal result | **`storageBytes` (the disk room)**; `cushionBytes` and `tail` (per-piece `totalBytes`, `missingBytes`, `bytesPerSecond`) are computed from the film's pieces and rates, not from the disk room, but with the reason `cushion-exceeds-storage` they bound it (`cushionBytes > storageBytes`) |
| the rest of the progress answer | `ViewerRequests.js:851-895`: `state`, `processedSeconds`, `inputBytes`, `outputMbps`, heights, `servingVerdict`, `minimumBufferSeconds`, `operations`, `inputCaptures` | none |
| tunnel `proxy-state` | `tunnel-client.js:686-690`; built by `describeSelf` (`bin/cli.js:430-460`) from `collectHealthMetrics` (`health-collector.js:50-56`: `cpuLoad`, `memFree` of memory, `uptime`), `encodeSpeedX`, `encodeOccupiedCostSec`, `holds` (torrent hashes) | none |
| `GET /health`, `/healthz` | `routes/health/get.js`, `routes/healthz/get.js`: `ok`, `version`, `reason` | none |
| `409` refusals of a session | `services/server/http-responses.js:14-38`; `figures` built at `OutputOpening.js:99`, `:630`, `Renditions.js:1672`, `:1717`, `output-format.js:123`, `:327`: `speedX`, `machineSpeedX`, `width`, `height`, `fps`, `encoder`, `offeredHeights`, `soundtracks` | none |
| `viewing-advice`, `session-gone` (new) | this change | none (four quality fields; an id) |
| `subtitle-cues`, `chapters-changed`, `probe`, `pong` | `data-channel-handler.js:10-33` | none |
| the proxy's own log | `logger` to stdout and the log file (`docs/logs.md:39`); `describe()` of the budget and the `playback readiness` line print `storageBytes`, `cushionBytes`, `tail` | not sent to the client or the server: nothing in `services/` or `bin/` ships the proxy's log to the server (`grep` for a log sender finds only the torrent worker's forward to its own main thread, `services/torrent/worker/worker.js:67`); an operator reads it with `docker logs` or the file |

Inside the proxy nothing changes: the forecast still computes with `sourceStorageBytes` and `cushionBytes` and still notes the
storage demand (`ViewerRequests.js:1234-1236`).

Removal. `getSessionProgress` deletes `cushionBytes`, `storageBytes` and `tail` from the forecast before answering, beside
`firstRequiredStages`, `holdingRun`, `holdingTail` (`ViewerRequests.js:1370-1372`, the same step as `463d5bad`), after the log line and
after `notePlaybackStorageDemand` have read them. The same removal applies to a result that is stored (design, "The answers"): a kept
result is stored without them. The page reads none of the three: `git grep` of `cushionBytes|storageBytes|cushion_bytes` in `torrent-tv/server`
`origin/main` finds only the reason text `cushion-exceeds-storage` (`public/domain/waiting-text.js:281`, `test/waiting-text.test.js:74`);
no `playbackReadiness.tail` read in `public/` or the server's tests and fixtures. The proxy's own tests read `cushionBytes` from the
forecast function, not from the answer (`test/no-torrent/forecast-tail.test.js:246-249`, `fixtures/tail-film-forecast.json`), and
stay.

The start the proxy cannot hold is refused as `no-capacity`. Owner, 2026-12-20, verbatim: «тогда надо будет это подчистить там где осталось.
информация о свободном месте и его обработка это задача прокси», and «на текущую задачу то что мы обсудили по месту все же влияет»: a proxy
that cannot hold what a start without stops needs REFUSES with the EXISTING refusal `no-capacity` (the owner's «да» to "use the ready refusal,
not a separate message"); recovery is automatic. The server and the page hold no knowledge of the proxy's room and do no handling of it, so
the reason `cushion-exceeds-storage` and the page's line for it (`public/domain/waiting-text.js:280-281`, asserted by
`test/waiting-text.test.js:74`) go. Derived from the code:

1. The wait today. At `playback-readiness.js:1067-1087` the forecast returns `ready:false`, `delaySeconds:null`, reason
   `cushion-exceeds-storage` when the stock the start has to hold exceeds the room («no wait makes the start safe»), and the viewer keeps
   waiting. It arises only when the swarm is slower than the film plays (12 MB/s does not reach it, `test/no-torrent/forecast-tail.test.js:252-256`;
   1.4 MB/s does, `:238-247`, meta#239).
2. Where `no-capacity` is produced today: only when an output is opened, `POST /api/transcode-sessions`
   (`routes/api/transcode-sessions/post.js:204-205` -> `replyNoCapacity`, `services/server/http-responses.js:32-38`), from
   `OutputOpening.#claimOrRefuse` (`:84-100`, «this machine has no place for one more encoder», `figures {speedX, outputKey}`) and from the
   quality decision bound by the machine (`:616-631`, `figures {width, height, fps, encoder, speedX, soundtracks}`). Status `409`, body
   `{error, outcome: "no-capacity", reason, figures}`. Nothing is created before it: the refusal comes before the output exists.
3. What the page does with it today (server `origin/main` bf8d405): only on the opening request. `torrent-session.js:1152` turns the
   `409` with `outcome: "no-capacity"` into `NoCapacityError` (`public/domain/proxy-outcome.js:182-199`); `loading.js:5434-5446` catches it
   around the opening, notes the proxy in `#refusedProxiesForThisOpen`, asks which proxies can serve the file (`#proxiesThatCanServe`),
   restricts the pool to them (`#restrictProxiesToPool`) and opens the file again (`#playVideoFile`); with none left it arms the retryable
   stall (`proxyCannotKeepUp`, `:163`: outside this change, meta#544).
4. The page does NOT handle it from the progress path. `fetchTranscodeProgress` (`torrent-session.js:1553-1566`) reads every `409` as
   «the seek replaced this request's generation» and returns `null`, and every other non-2xx as unreadable and returns `null` (the proxy
   itself answers `409` for a superseded generation, `routes/api/transcode-sessions/progress/get.js:25-27`). A `no-capacity` sent on
   the progress path would be dropped. The consumers of that function are six: the start's own two (`#startTranscodeProgressPoll`,
   `loading.js:5744-5778`, which stops its loop only for `output-failed`; `#waitForPrebuffer`, `:5556`, which swallows every error of the read
   and warns), the seek hold (`:1336`), the buffering poll (`:1130`), the two reconnect probes (`:4948`, `:5116`) and the playlist wait
   (`torrent-session.js:1457`). So the page change is in scope; every consumer is handled (item 10).
5. Which request gets the refusal. Owner, 2026-12-20, by the coordinator (the owner's standing rules «никакой кнопки ретрай, любое
   восстановление должно происходить автоматически, в фоне, максимально незаметно для пользователя» and "a proxy that can't serve: find
   another proxy and continue viewing from the same place"): any new wait whose playback stock does not fit the room. So there is no
   marker on the request: every progress request that is answered from a forecast whose finding is the stock not fitting the room gets
   the refusal, whichever wait it belongs to (start, seek hold, stall wait, reconnect probe), for a viewer the proxy holds. A request that
   names no viewer has no link reading and its forecast ends at `link-rate-unavailable` before the stock (`playback-readiness.js:477`):
   there is no finding to refuse. A
   request that is answered without a forecast (the stub of a viewer that is not waiting, design "The answers") is never refused.
6. What "waiting viewer" means for a film that was playing. The forecast runs only for a viewer whose own report says it is waiting (design,
   "When the forecast runs": `Viewer.waiting`, set from the report's `waiting` field, `Viewer.js:812-821`, `net-report.js:31`). A viewer
   that stalls or has just seeked reports `waiting` and is in the waiting phase again, so the same finding reaches it; a viewer that plays
   (`waiting` false) or has paused is answered by the stub and cannot be refused.
7. What the proxy answers. `getSessionProgress` returns a refusal and the route answers `replyNoCapacity(reply, { reason, figures: null })`:
   status `409`, body `{error: "This proxy cannot take this video now: the film downloads slower than it plays.", outcome: "no-capacity",
   reason: "the film downloads slower than it plays", figures: null}`. No `playbackReadiness`, no number, no word of storage, room, stock or
   disk. The forecast function, its log line and its tests keep `cushion-exceeds-storage` (the owner: handling of the room is the proxy's
   task); the mapping is at the answer boundary, next to the deletions of `ViewerRequests.js:1370-1372`. Because every such request is refused,
   the reason `download-slower-than-playback` of the previous revision is sent by no case and is dropped (spec, tasks, the page's text and tests).
8. Interplay with what the proxy keeps. The finding has `delaySeconds: null`, and only a positive finite wait is kept (design, "What a
   result is true of"), so no kept result exists for it and none is served; the run of the forecast ends as any run does (AC-4) and leaves no
   state. The refusal is not a `ready: true` and carries no `playbackReadiness`, so «a kept result never authorises playback» is untouched:
   nothing the refusal does lets the page start. The viewer's phase is not changed by it: it is read, as always, from the viewer's own report.
   Cost, stated: while no other proxy can serve and the page goes on asking, each request recomputes the forecast, as it does today for this
   finding (a null wait is not kept); this is inside the waiting phase, where a forecast is allowed, and ends at the first answer that is not the
   refusal or when the page moves the viewer.
9. The proxy does NOT let the viewer go at the refusal (this reverses the previous revision, which released it). Derived from the code:
   (a) the page may be unable to move (no other proxy can serve) and then goes on waiting on this proxy, which needs the viewer, its output and its
   run state; a release at the refusal makes the next request answer `404` (`progress/get.js:28-30`), and the page's `SESSION_EVENTS.GONE` path would
   rebuild the session on this same proxy (`loading.js:2810-2830`), a loop; (b) the page's own move releases the session through the release route
   (`switchToVideoFile` calls `releaseActiveTranscodeSessions({ reason: "switch-file" })`, `loading.js:3262`), which calls
   `OutputLifecycle.releaseSessionConsumer` (`:311-360`): `viewerLeaves` frees the viewer's stock reserve (`releasePlaybackStorageDemand`,
   `OutputLifecycle.js:435`), its run state and kept results end with the viewer, and an output nobody else needs is disposed unless a response already
   begun or a repeated request still needs it (`viewers.stillNeeded`, `:340-345`); (c) the connection of the refusing proxy is closed by the page's
   move (`#restrictProxiesToPool` closes `#proxy`), which also lets the viewer go. So while the page re-selects, the proxy keeps serving the
   output it has: the player's buffer is the page's and the segments already served are not taken back; after the move nothing is served for
   the viewer. The reserve of the room is held until the viewer leaves, which is rule 1.
10. What the page does with the refusal (server change, `proxy-advice-replaces-keepalive`). `fetchTranscodeProgress` throws `NoCapacityError` for a
   `409` whose body says `outcome: "no-capacity"` and keeps `null` for every other `409`. Every consumer that waits for a forecast moves the
   viewer by the page's recovery ladder, Level 2 (`loading.js:4842-4848`: re-select, possibly another proxy, and replay the file with a
   server-side seek to the captured position; `#resumePlayback`, `:5165-5168`), with the refusing proxy excluded as the opening's refusal
   excludes it (`#refusedProxiesForThisOpen`, `:5434-5446`): the start (opening, `#startTranscodeProgressPoll`, `#waitForPrebuffer`), the seek hold,
   the stall wait (the buffering poll); the reconnect probes read the refusal as an answer (the session exists) and the next wait meets
   it. No new request, no poll, no visible retry. The page asks the server which proxies can serve once per wait.
11. When no other proxy can serve. The page keeps asking at its own cadence and the proxy keeps refusing (item 8). The refusal carries no
   readiness, so the page's waits read it as an unreadable answer: the seek hold and the start keep the overlay as it was and warn once on the
   edge (`loading.js:1338-1346`, `:5558-5568`); the overlay text is the last one the page had, or «Playback measurements have not arrived»
   (`waiting-text.js:262`, the reason the page assumes before any answer). The wait ends when the swarm is faster or the room is freed and the
   proxy answers a forecast that fits. The page's visible Retry stall (`#armRetryableStall`, `proxyCannotKeepUp`) is the opening's existing
   ending and is not used by the waits that follow it.
12. The order. Proxy first: a page that is installed reads the `409` as a superseded generation (`torrent-session.js:1553-1566`) and drops it,
   so it keeps waiting as it does today (the overlay as it was, or «Playback measurements have not arrived»); nothing plays that did not and
   nothing stops that played. Then the server release moves the viewers. One deployed pair, no compatibility code.
13. Out of this change (meta#544): the server's choice of a proxy by room, a confirmation held by the server, the page getting only
   contacts, the re-ask rule. The server's `can-serve` question (`/api/proxy-clients/can-serve`) answers by arithmetic on the proxies'
   benchmarks and does not know the room, so a proxy it names may refuse in turn; the page excludes each refuser for the viewing and asks again.

Test shape (AC-20): the keys of every outgoing object, recursively, in the normal case and in the `cushion-exceeds-storage` case, none
named `storageBytes`, `sourceStorageBytes`, `cushionBytes`, `tail`, `freeBytes`, `capacityBytes`; and, because a figure can travel under another name,
the derived names are those found in the code, `storageBytes` (`:1076`, `:1086`), `cushionBytes` (`:1078`, `:1086`, `:1099`), `tail` (`:1063`, `:1086`, `:1136`) whose items hold `totalBytes`, `missingBytes` and `bytesPerSecond`; no other field of the result is built from `sourceStorageBytes` (`grep` finds it only at `:1076`). The fixture sets distinctive numbers (the disk capacity S, another output's reserve R, the cushion C) and asserts that the serialised
answer contains none of the values S, S - R, R, C.

## The forecast's inputs: the read rule (revised 2026-12-20 after review round 1 of proxy PR #130)

Review found that the first rule, a list of noise leaves with every other leaf a mark, made every leaf of the page's report a mark:
`requestDemand.capture.revision` (a counter the page raises with every report, `public/domain/net-report.js:396` on server `origin/main`
bf8d405, reports every 1.5 s), `requestDemand.report.snapshotAt`, the ages `releasedAgeMs` and `closedAgeMs`, the bytes `receivedBytes` of an open
request. So every page report ended the kept result, and it served only the requests between two reports. The list was made from names and from the
replay, which carries no capture or demand field; the code of `predict` had not been read leaf by leaf (the earlier text of this section said so).

**The principle: the read rule.** A leaf of the forecast's input is a mark only if `predictPlaybackReadiness` and the code it calls
(`playback-readiness.js`, `request-demand.js`, `forecast-tail`, `downloadForecast`) read it to compute `ready`, `delaySeconds` or
`reason`, and its value is a fact of the viewing: it changes by an event, not by the passing of time. Every other leaf is noise, in one of three
classes, and a leaf in no class is a mark (the rule fails toward computing).

1. **Not read.** The code never reads the leaf, so it cannot change the answer: noise by definition. Each is listed with the anchor «not read by predict».
2. **A clock age of an identified event.** The code reads `now - event`, an age that grows by itself; the event is identified by leaves that stay marks
   (a request's route and index, a stream's state and `sn`), and a new event is a new identity. Noise.
3. **A progress or rate the forecast carries forward in time.** The code reads a quantity that the forecast itself extrapolates over its stated wait
   (the encoder's processed seconds, a measured rate, the bytes received of an in-flight fragment, the pieces the encoder makes in its order). Noise;
   safe by the kept result's own horizon (rule 3 of "What a result is true of") and, for the rates and the encoder, by the replay below.

What `predict` reads of `requestDemand`, traced in the code and, for the branch a start wait takes, with a recording proxy over the input (a
throwaway run of the scene of `forecast-state-scene.js`; 2026-12-20): `capture.epoch` and `capture.generation`
(`request-demand.js:349`, `playback-readiness.js:492`, `:804`), `report.available`, `.epoch`, `.cut.open`, `.cut.closed`, `.cut.identity`, `.open[]` (`id`
for the duplicate check, `path`, `method`, `link`, `receivedBytes`, `releasedAgeMs`), `.closed[]` (`outcome`, `method`, `path`, `receivedBytes`,
`closedAgeMs` only to pick the newest, `request-demand.js:524-526`), `.streams.video|audio` (`state`, `sn`, `releasedAgeMs`),
`.forwardLimitSeconds`, `outputs[]` (`sessionId`, `audioTrackIndex`, `segmentFormat`, `initFacts`, `playlistBytes`). Not read:
`capture.revision`, `capture.startedAt`, `capture.completedAt`, `report.snapshotAt` (validated at `request-demand.js:105`, never read again),
`open[].attempt`, `closed[].attempt`, `closed[].link`, `closed[].releasedAgeMs`; and, in `input`, `bufferLimitSeconds` (named only in the JSDoc,
`playback-readiness.js:251`).

| Leaf | Read at | How it changes | Class |
|---|---|---|---|
| `requestDemand.capture.revision`, `.startedAt`, `.completedAt` | not read | every report | 1 not read |
| `requestDemand.report.snapshotAt` | not read after `request-demand.js:105` | every report | 1 not read |
| `requestDemand.report.open[].attempt`, `closed[].attempt`, `closed[].link`, `closed[].releasedAgeMs` | not read | with the request | 1 not read |
| `bufferLimitSeconds` | not read (`playback-readiness.js:251`, JSDoc) | the device's limit | 1 not read |
| `requestDemand.receivedAtAgeMs` | `request-demand.js:376` (`releaseAt`) | with time | 2 age (as before) |
| `open[].releasedAgeMs`, `streams.*.releasedAgeMs`, `closed[].closedAgeMs` (its order among entries is all that is read) | `request-demand.js:431`, `:435`, `:540`, and `:526` (the order) | with time | 2 age; the event is `open[].id` and route, or the stream's `state` and `sn` |
| tracks' `samples[].ageMs` of the browser services | as before | with time | 2 age (as before) |
| `open[].receivedBytes` | `request-demand.js:430`, `:537-538` | grows with the transfer | 3 progress |
| `now`, `linkReadings`, sources' rate readings, `processedSeconds`, `processingRanges.end`, tracks' `readings`, `geometry`, the ranges' `availableAt` times and capture clocks | as before | with time and with every request | 3 (as before) |
| `resources.processor.capacityShare`, `.penalties[].penalty`, `.background.costSecondsPerSecond` (`ViewerRequests.js` `#resourcesOf`) | the host's measured load share and the measured cost of other runs (`processor.leftKnown()` reads `HostLoad`'s latest reading, `availability()`) | with the host's load | **mark, until measured**: the forecast reads them, and nothing read in the code or the logs shows that it only carries them forward in time (the logs carry none of them). If AC-19 shows they end the kept result at nearly every request, they are listed as class 3 with that measurement as their anchor, not before |
| the pieces the encoder has made: `readySegmentIndices`, `segmentSizesBytes` | `playback-readiness.js:381`, `:389`, `:547` (the pieces still to make and their sizes) | a piece is added in the encoder's order | 3 progress, as an append-only mark: the kept result ends if a piece disappears or changes its size, or if an index below the highest kept one appears |
| everything else read: `positionSeconds`, `bufferedAheadSeconds`, `tracks[].clientRanges` and `segments`, `durationSeconds`, `reserveSeconds`, `lookaheadSeconds`, `requiredAudio`, `sourceStorageBytes`, the sources' `complete`, `residence`, `downloadForecast.ranges` with whether a piece has an arrival time, run identity and state, `resources.processor.capacityKnown`, `.penalties[].measured`, `.background.outputs`, `.memory` facts, `open[].id`, `.path`, `.method`, `.link`, `streams.*.state`, `.sn`, `report.forwardLimitSeconds` (`request-demand.js:443-446`), `.epoch`, `.cut`, `available`, `capture.epoch`, `.generation`, the subtitle chosen | various | by an event | mark |

The browser's buffer (`bufferedAheadSeconds`) and the position are read, so they are marks: the kept result ends at a real change of the page's
buffer. In a start wait the page keeps the video paused while hls.js fills the buffer (`loading.js:5473-5476`), so the position is still and the
buffer changes when a fragment is appended (the replay below: the buffer changed in 32 of 776 pairs, the position in 1).

**The mechanical guard.**

- The default is the mark. `stored-forecast.js` holds a table of noise rules; each rule has a class (`not-read`, `age`, `progress`) and an
  anchor comment: for `not-read` the words «not read by predict» and the file and line of the nearest read or of the validation. A leaf matched by no
  rule is a mark, so a field the input gains later ends a kept result until someone reads the code and lists it.
- A test checks the `not-read` rules against the code: for each listed leaf, a real input (the scene's, captured at the `predict` boundary) is
  changed at that leaf alone, and `predict` must return the result it returned before (deep equal); and a recording proxy over the input of the
  scene's runs must show the leaf is never read. A rule whose leaf the forecast reads fails that test; so a listed noise cannot be wrong
  silently.
- A test names the leaves of that real input that are neither a mark nor a rule, as a list in its failure message when a leaf has appeared
  that no rule names, so a new leaf is seen and not only compared; it does not fail the build, since the default is safe.
- The `append-only` mark of the made pieces is compared by the rule above, not by deep equality.

## What a result is true of

A finished result is kept only if it says "not ready" with a stated wait: `ready === false` and
`delaySeconds` a positive finite number. Nothing else is kept: a `ready: true` result, a result with no
stated wait (`delaySeconds: null`: the reasons that say a figure is unavailable) are not stored, and the
next request computes.

A kept result is still true for a request when all of:

1. it is for the request's generation;
2. its marks equal the marks of the request's own `input` (the `input` is built as it is today, with the
   statistics read and the readings added; only the synchronous forecast is skipped);
3. the wait the forecast itself stated has not passed: `performance.now() < beganAt + delaySeconds * 1000`
   (`beganAt` is the `performance.now()` at the begin of the run that produced it; the forecast measures
   its delay from its own `now`, `playback-readiness.js:1098`, `predictedStartAt`).

Why this is the right test, each part from a measurement:

- Rule 3 is the forecast's own claim: "not ready until about now plus D". After D it says nothing, so the
  proxy asks the forecast again. No age is chosen.
- Rule 2 uses marks only. The rate readings are not marks: they differ on every request (meta#197), and in
  the logged sequences a not-ready answer whose marks were unchanged was never followed by a ready one
  inside its stated wait (0 of 251 served pairs; with the cheap marks alone, without the source pieces, 3 of
  386 were, by 0.5 to 3.5 s: so the source pieces are marks, and the statistics are read on every request).
- A stored answer never raises `ready`: only `false` is stored.

Nothing here is a number the design chose. If the HA run shows a stored result served long after the viewing
changed in a way no mark names, the cause is a missing mark, found from the log line that ends a service
(see "Logging"), not an age to add.

### The guarantee: a stored result never authorises playback a fresh run would refuse

By construction, in code:

1. `finishForecast` stores a result only when `ready === false` (and a stated wait). A stored object has
   `ready: false`; the served answer is built from it and sets no `ready`.
2. The page releases only on `ready === true` (`public/domain/readiness-gate.js:30-41`, `readinessVerdict`:
   no forecast, a version other than 1, or `ready !== true` is `wait`). A request that finds a stored result
   never gets `ready: true` from it.
3. The cost of an error is the other direction, a later release: the page waits until the stated wait ends
   or a mark changes, at which point the request computes. In the logged flips, the marks changed before the
   release in 80 of 81 and the stated wait had passed in the 81st.

## The answers

| State found | Answer | The page reads it |
|---|---|---|
| idle, or finished and no longer true | the request begins a run and answers with its result, as today; the result is kept if keepable | as today |
| the viewer is not in the phase `waiting` | the cheap fields, `outputMbps: null`, `playbackReadiness` `{ version: 1, ready: false, delaySeconds: null, ..., reason: "viewer-not-waiting", subtitles }`, no snapshot marks, no `inputCaptures` | `wait` (never released on it); in practice only an old page's keepalive and the one-time probes get it |
| running (same generation) | `playbackReadiness: { version: 1, ready: false, delaySeconds: null, bufferedSeconds: null, reserveSeconds: null, neededSeconds: null, reason: "forecast-running", preparedSegments: null, bufferedAtStartSeconds: null, subtitles }`, no snapshot marks, no `inputCaptures`; the cheap fields of the progress | `wait` with that reason (`readiness-gate.js:30-41`) |
| finished and true | the kept result with `delaySeconds` replaced by the stated wait that remains (positive by rule 3), `subtitles` computed now (`withSubtitleReadiness`, the one cheap call, applied again so the page's subtitle gate is current), `snapshotAtProxyMs`, `snapshotClockEpoch` and `inputCaptures` removed, and `stored: { ageMs }` added | `wait`; `delaySeconds` counts down, as a fresh answer's does |

`stored: { ageMs }` is the field that says the answer is a stored one: absent from a fresh answer, present in a
served one, with the age of the run that made it. The page ignores a field it does not read.

Why no snapshot marks on a served answer: the page bounds a snapshot's age from them
(`public/domain/progress-snapshot-age.js`, `requestSnapshotAgeRange` returns null when the snapshot began before
the request was received) and, with `inputCaptures`, reports the captures it saw
(`public/domain/torrent-session.js:1585-1586`). An answer made by an earlier run is not a snapshot of this
request, so it states none: the route's `snapshotTransport` marks are null (`get.js:35-38`) and the page
leaves the age unknown, as the page's own documents say for a missing mark. `operations` stay: the page reads
them for its download statistics (`loading.js:1131`, `:5564`).

### The page's loops (`torrent-tv/server` `origin/main` bf8d405)

| Loop | What it does with the answer | With a stored answer |
|---|---|---|
| start wait (`loading.js:5549`) | asks when 1.5 s have passed since the last request began, or the buffer grew; `readinessVerdict` releases on `ready: true` only; else shows the waiting model (`reason`, `delaySeconds`) and logs `prebuffer waiting` on a change of reason | waits as for a fresh not-ready answer; the asks that follow are answered from the stored result, cheaper by the forecast |
| the 1 s poll (`loading.js:5744`, until prebuffer) | renders and dispatches whatever answer it gets | the stored answer is a not-ready answer with a counting delay |
| seek hold (`loading.js:1326`, `:1392`) | `nextSeekHoldAsk(readiness, 1500)`: asks after `min(1500, delaySeconds * 1000)` when the delay is positive and finite | asks at the remaining wait, so it meets the fresh run exactly when the stored result ends |
| keepalive (`torrent-session.js:576`, 30 s) | a URL with no `generation`, not awaited; the answer is dispatched | same |

None of them reads `stored`; none can release on a stored answer.

## The state

In `ViewerPlaybackState`, in the per-viewer record (`#stateFor`) beside `ratesByOutput` and `waits`:
`forecasts`, a `Map` from the output object to `{ run, kept }`.

- `run`: `{ generation, beganAt, told }` or absent: the action it was begun for (the `requestGeneration`
  of `getSessionProgress`, `ViewerRequests.js:822`: a number, or null for a viewer with no assignments),
  `performance.now()` at its begin, and how many requests it has told to wait.
- `kept`: `{ generation, beganAt, finishedAt, marks, predicted, served }` or absent: the forecast's own
  result (before the subtitle term), the marks of the `input` it was computed from, and how many requests it
  has served.

```
beginForecast(viewer, output, generation)
  -> { run, kept }   the caller builds its input, then asks keptStillTrue and, if not, computes
   | { running }     a run for this generation is in progress; its `told` was incremented
keptStillTrue(viewer, output, run, marks, nowMs)
  -> { answer, ageMs, remainingSeconds } | { ended: <cause> } | null
finishForecast(viewer, output, run, { marks, predicted })
  -> { told, durationMs } | null        the run ends; `kept` replaced or cleared
endForecast(viewer, output, run) -> { told, durationMs } | null      the run ends with no result
```

- `beginForecast`: a viewer that is not an object (no consumer, or none the proxy holds) keeps no state: it
  gets a `{ run }` that is not stored and computes as before. A run kept for the same generation:
  `told += 1`, `{ running }`. Otherwise a new run replaces any run of another generation, and a `kept` of
  another generation stays until the run finishes, where it is replaced (a generation never matches a result of
  another).
- `keptStillTrue`: the three rules of "What a result is true of"; `{ ended: "marks" | "wait" |
  "generation" }` names why a kept result was not served, for the log; the pure rules live in
  `services/viewer/stored-forecast.js` (`keepable(predicted)`, `stillTrue(kept, marks, nowMs)`), so the replay
  test calls them with no manager.
- `finishForecast` removes the run only when it is the run passed in (a replaced or dropped run's late end
  changes nothing and creates no state); it sets `kept` when `keepable`, clears it otherwise.
- `endForecast` is `finishForecast` with no result: a run that throws or returns null leaves `kept` as it was.
  A kept result left by a run that threw is compared again by the next request, so it cannot be served
  untrue.
- `forgetOutput`, `forgetViewerOutput` and `forgetViewer` drop `forecasts`; `#deleteIfEmpty` counts it.

`ViewerRequests` (`services/server/ViewerRequests.js`): `getSessionProgress` calls `#forecastFor(...)` where it
called `#playbackReadinessFor` (`:851`). `#forecastFor` calls `beginForecast`; for `{ running }` it logs the first
told request, says it to the wait observer (`observeWait?.(sourceKey, "process", { process: "P14", phase:
"event", sessionId, consumerId, outcome: "forecast-running" })`) and returns `forecastRunning(subtitles)` from
`services/server/forecast-stub.js`. For `{ run }` it calls `#playbackReadinessFor` with the `run` and `kept`;
the body is unchanged up to the `input` (`:1226`). There, in place of `predict` (`:1234`):

```
const marks = forecastMarks(input);                       // services/viewer/stored-forecast.js
const kept = state.keptStillTrue(viewer, session, run, marks, performance.now());
const predicted = kept?.answer ?? this.#host.playbackReadiness.predict(input);
```

then `notePlaybackStorageDemand`, `noteForecast` and the `readiness parts` line only when `predict` ran (a
served request logs `start forecast 0ms` and names the stored result: see "Logging"); `withSubtitleReadiness`
and the rest as now; `finishForecast` after a computed result; `endForecast` in a `finally` otherwise. The
begin and the first line of `#playbackReadinessFor` run in one synchronous stretch, so no request can slip in.

## Lifecycle, for the run of viewer V on output O

| Event | Effect |
|---|---|
| a request, no run kept | begin a run; build the input; compute (or serve a true `kept`); answer |
| a request, a run in progress for the same generation | `told += 1`; no statistics read, no forecast, no change to any measurement; answered `forecast-running` |
| a request, a run in progress for another generation (a seek) | begins its own run, replacing the old; the old ends at its next ownership check, returns null, and is answered `409`/`404` as now; the replaced run's end is logged at the replacement if it told a request (`beginForecast` returns what it replaced) |
| the run computes | `finishForecast`: `kept` is the result if keepable, else cleared |
| the run serves a true `kept` | `served += 1`; `kept` stays |
| the run finds `kept` untrue | computes; the log names the cause; `kept` is replaced or cleared at the finish |
| the run throws | run removed in `finally`; its request gets the error as now; `kept` as it was |
| the run returns null | run removed |
| the run never settles (the statistics call of `ViewerRequests.js:1189` does not return) | the run stays held; each later request for V and O is answered `forecast-running` at once, and the first says so in the log, until the call settles, a seek (another generation), the viewer leaving the waiting phase or departing, or the output ending. See "A statistics call that does not return" |
| viewer leaves waiting, departs, output disposed | `forgetForecasts`, `forgetViewer`, `forgetViewerOutput`, `forgetOutput` drop the record; a late end finds none; a run that told a request is logged as dropped, with the cause, before the record goes (`runsEnding`, as `servicesEnding` does for a kept result) |
| proxy restart | memory only |

### A statistics call that does not return

From the code (read 2026-12-20): the call is `getSourceStats` (`torrent-pool-ports.js:68`) -> `torrentPool.getFileStats` ->
`worker/client.js:382` -> `channel.js:64` `call`, which posts a message to the torrent worker thread and waits for its reply; it has no timer
(`channel.js:64-76`). The worker answers `FILE_STATS` in its own message loop (`worker.js:541`, synchronous in the worker). The call
settles when the worker replies, or is rejected when the channel closes (`channel.js:104-110`, `close` rejects every pending call), and
`ViewerRequests.js:1190-1193` turns a rejection into `stats = null`, so the run ends. A call that never returns therefore means the worker
thread is blocked and the channel not closed. The code has no case where one reply is lost and the worker stays alive (a reply is posted
by the same handler that took the message, keyed by id).

- **Before this change**: every request ran its own `await getSourceStats`, so with a blocked worker every request hung on its own call, and
  each later request added another pending call and another run: the same thread, the same lack of an answer, and the pile the
  change removes. So a hung call already left every progress request without an answer.
- **After**: the first request hangs on the call, as before; each later request of that viewer, output and action is answered at once with
  `forecast-running` (`200`, the cheap fields, no number), so the page's loop keeps its cadence and the proxy adds no pending call. The
  consequence the change states: while the worker is blocked the viewer is told "running" and not "ready", which is the true state; it
  ends with the worker's reply, the channel's closing, a seek, the viewer leaving the waiting phase or departing, or the output ending.
- A bounded wait is not derivable from the code: the only bound the code has is the channel's close; any other would be a chosen
  number (nothing in the copied logs gives one: the longest statistics call is 6,531 ms of 12,748). No bound is added. The log says the
  first told request of a run and its end; a run that ends only by being dropped is now logged as dropped
  with its cause and the time it ran ("Logging"), so a hung call is seen in the log by the dropped line's `n` ms.

### Readings

A report that arrives during a run replaces `netReport`. The run read its report once, at its start (`:959`), and
added its link sample then (`:978`); a later report changes neither, so the run's `linkReadings` stay as they
were. The shared measurements are written only by the one run that holds the viewer's output, so the reads at
`:978` and `:1226` see the same measurements (today an overlapping request writes between them). The next run reads
the newest report at its start. A request that serves a kept result is a run that skips `predict` only: it reads the
report, adds the link sample and the source rate readings exactly as a run does, so the rate trends keep every
reading they get today. The run still reads live state after its awaits (`viewerSecondsOn` at `:1020` and `:1174`,
the segment store, the encoder runs); this change does not touch it.

## Bounds

At most one record per viewer and output, as `ratesByOutput`'s bound (`ViewerPlaybackState.js:14`): one run
object and one kept result (the forecast's answer fields and `operations`, the size of what the route already
serialises per request). Nothing stays for an idle viewer: both are dropped with it, and the memory is not
grown by the number of requests.

## Logging

- First told request of a run: `forecast run <session> consumer=<id>: running for <n>ms; a progress request
  that arrives meanwhile is answered "forecast-running" and starts no run`.
- End of a run that told any: `forecast run <session> consumer=<id>: ended after <n>ms; <k> progress
  request(s) were told to wait while it ran`.
- First service of a kept result: `forecast kept <session> consumer=<id>: answered from the run of <n>ms ago
  (reason <reason>, wait <s>s)`.
- End of the service (the request that found `kept` untrue, or the output's end): `forecast kept <session>
  consumer=<id>: ended after <n>ms and <k> request(s) answered from it; <cause>`, the cause one of `a mark
  changed: <name of the first mark that differs>`, `its stated wait passed`, `the action changed`.
- The `readiness parts` line of a served request reads `start forecast 0ms (kept)`; its figure stays in the
  field the parser reads (`start forecast <n>ms, in all <m>ms`).

- The end of a run that told a request and does not finish with a result of its own (replaced by a newer action, or dropped with its viewer
  leaving the waiting phase or departing, or with its output) is logged at that event, from the state, not from a request:
  `forecast run <session> consumer=<id>: dropped after <n>ms; <k> progress request(s) were told to wait while it ran; <cause>`, the cause
  `the action changed`, `the viewer left the waiting phase`, `the viewer left` or `the output ended`. Why: the log's rule is that a state
  change is logged at its edges (above); the first line of such a run had no end line, and a run held by a hung statistics call
  shows nowhere but here. A run that told none logs nothing, as before; the late end of the dropped run finds no state and logs nothing.
A kept result that is never ended shows the first line and never the second. `ForecastDiagnostics`' minute line
is not changed (`forecast-diagnostics.test.js:37`, `:50`).

## The 30 s progress request of the page and its replacement

Owner decision, 2026-12-20: no 30 s progress request in playback or pause; presence has been taken from the
connection since 2026-09-05, sessions expire only after confirmed absence plus 30 minutes, and the keepalive is kept
only to read the height; the proxy tells the page the new height when it changes it.

### What the keepalive is for, from the code (each claim with its anchor)

1. Presence: **no longer.** The page's own comment says so (`torrent-session.js:462-469`, «Presence is no longer what
   this is for. Since 2026-09-05 the proxy learns that a viewer is here from the CONNECTION»). On the proxy, a session
   is disposed after `sessionTtlMs` (30 min, `wire-outputs.js:102`) of `OutputRetention.expired`, and `outputNeeded`
   is true while a viewer is on the output (`Viewers.stillNeeded` → `forOutput(output).size > 0`,
   `Viewers.js:259`; `wire-outputs.js:520`) or while assignments hold it (`OutputLifecycle.js:140-146`). A progress
   request touches `lastAccessedAt` (`ViewerRequests.js:814`) and nothing reads it. Verified: the keepalive does
   not keep a session alive. The comment at `torrent-session.js:13-16` («well below the proxy's ten-minute session
   timeout») is outdated, as the owner says.
2. The reading it brings back: **four fields, not only the height.** The answer is dispatched as `SESSION_EVENTS.PROGRESS`
   (`torrent-session.js:526`), the one listener is `loading.js:821-824`, which calls `#noteEffectiveQuality`
   (`loading.js:6378`): `servingVerdict` (`#noteServingVerdict`, `:6187`), `minimumBufferSeconds` (the cushion for a
   quality switch, `:4592`), `requestedHeight` and `requestedUrgent` (`#followQualityRequest`: the page follows the
   proxy's request in automatic quality). The other fields of the answer (`currentHeight`, `offeredHeights`,
   `outputMbps`, `playbackReadiness`) are not read from this poll.
3. **Another purpose the owner's description does not name: session-gone detection.** A `404` to the keepalive
   deletes the session from the page's set and dispatches `SESSION_EVENTS.GONE` (`torrent-session.js:548-559`), and
   `loading.js:820` rebuilds the session at the same position. The proxy disposes a live viewer's outputs without
   the viewer leaving: when an encoder fails, every output made by it is disposed at once
   (`services/encode/EncodeRuns.js:1750-1767`: «THE ONE DISPOSAL THAT DOES NOT ASK WHETHER ASSIGNMENTS STILL HOLD
   IT»), and a rendition is retired (`Renditions.js:1285`). Without the keepalive the page learns it only from a
   failing segment request. A proxy restart is different: it closes the connection and the page's reconnect flow
   probes the session once (`loading.js:4948`), which stays.

So the replacement carries the four fields and the end of a session.

### The existing messages from the proxy to the page, and the new ones

The proxy already pushes unsolicited JSON messages on the data channel, documented in the header of
`services/transport/data-channel-handler.js:10-33` and in `docs/browser-proxy-contract.md:66` and `:337`: `subtitle-cues`
(`publishSubtitleCues`, `data-channel-handler.js:869`, sent to `channelOfViewer(consumerId)`) and `chapters-changed`
(`:748-756`). The page receives them in `public/domain/webrtc-proxy.js:989-1011` and dispatches through `onSubtitleCues`
and `onChaptersChanged`, which `loading.js:4152-4153` assigns. A message of another type with no `requestId` is
ignored by an older page (`webrtc-proxy.js:1040`: `#pending.get(undefined)` finds nothing). No message for quality or
session end exists: the message types in the handler are `request`, `request-cancel`, `ping`, `probe-echo`, `tunnel-unseen` (browser to proxy) and `probe`, `response-start`, `response-error`, `pong`, `subtitle-cues`, `chapters-changed` (proxy to browser): none is about quality or the end of a session. Production
pages use the WebRTC transport only (`ProxyTransport.fromHttp` has no caller in `public/`).

New messages, following those: a typed JSON string, unsolicited, to the viewer's channel; each is a state, so a
repeated message is harmless; state first and event second, as `proxy-state` does (`README.md:116`: «sends
`proxy-state` when it changes and on every new connection»).

```
Proxy -> Browser
{ type: "viewing-advice", sessionId, requestedHeight, requestedUrgent, minimumBufferSeconds, servingVerdict }
{ type: "session-gone",   sessionId }
```

- `sessionId`: the id the page addressed, as in the progress answer (`ViewerRequests.js:855`).
- `viewing-advice` fields are the four fields above with the same meaning, taken from the same functions the progress
  answer uses (`standingAskFor`, `standingAskIsUrgent`, `minimumBufferSecondsFor`, `servingVerdictOf`,
  `ViewerRequests.js:867`, `:924-933`), so the two cannot differ.
- When it is sent: where the proxy already judges the viewer's report, which is an event and not a timer
  (`QualityController.noteViewerReported`, `QualityController.js:402`, called from the net-report route), after the
  judgement; it is sent only when the four values differ from those last sent to that viewer for that session (kept in
  `ViewerPlaybackState`, dropped with the viewer or output); and once when the viewer names itself on a connection
  (the `viewer` message, `data-channel-handler.js:1156-1164`, the place that learns which channel carries which viewer), so a page that reconnected has the state.
  **Only from that path** (review of proxy PR #130, 2026-12-20): the first wiring hung the send on `Viewers.present()` (`onPresent`,
  `Viewers.js:83`, `wire-outputs.js:398`), which also runs from `routes/api/sources/post.js:35`, `:38` and `routes/api/playback-plan/post.js:40` (and
  from `selectsSource`, `Viewers.js:90`), so a viewer that only posted a source or a plan was sent the advice again, with `again`
  overriding the "same values" test. The send is made by the naming path alone: the handler's `onViewerPresent` (`bin/cli.js:687`) calls
  `viewers.present(consumerId)` and then `viewerRequests.viewerNamed(viewer)`; `Viewers` has no `onPresent` callback and `present()` sends
  nothing. A route that presents the viewer sends nothing; the change-driven send (after the judgement of a report) is the only other one. The proxy's log says the first send of each change:
  `viewing advice <session> consumer=<id>: requested <h>p urgent=<b>, cushion <s>s, verdict <v>`.
- `session-gone`: sent to each viewer on a session the proxy disposes while the viewer is present (the point where
  `outputDisposed` runs, before the viewer's record is dropped).
- The page: `webrtc-proxy.js` gets `onViewingAdvice` and `onSessionGone` beside `onChaptersChanged`; `loading.js`
  assigns them next to `:4152`; the advice handler calls `#noteEffectiveQuality(advice)` with the same object
  fields, the gone handler does what the `404` branch does now (`deleteSession`, `SESSION_EVENTS.GONE`). The keepalive
  timer, `#keepSessionsAlive`, `SESSION_KEEPALIVE_MS`, `keepAliveTimer`, `#pingFailing` and the `404` branch go; the
  `SESSION_EVENTS.PROGRESS` event goes with its one listener (`events.js:153-165`), and its doc comment.
- Documented on both sides: proxy `docs/browser-proxy-contract.md` (a section «Viewing advice and session end») and the
  header of `data-channel-handler.js`; server `README.md` (its proxy-state/ping diagram section) and
  `docs/layout.md`, with a link to the proxy document.

### The page's other progress requests outside waiting, and which remain

| Request | Where | Verdict |
|---|---|---|
| keepalive, every 30 s | `torrent-session.js:481-576` | **removed**, replaced by the two messages |
| the start wait | `loading.js:5549` | legitimate: needs the forecast |
| `waitForHlsPlaylist` poll, at most once a second while the playlist is awaited | `torrent-session.js:1457` | legitimate: it is the start, `waiting` |
| the 1 s poll before the prebuffer | `loading.js:5744` | legitimate: the start; stopped by `stopProgressPoll` (`:5462`) |
| seek hold | `loading.js:1326` | legitimate: a seek is a new generation, `waiting` |
| the buffering poll, every 1.5 s | `loading.js:1109-1160` | legitimate while a stall is shown: needs the forecast for the overlay. It is stopped by `#clearBuffering`; a poll in flight when the viewer resumes is answered by the cheap fields |
| the reconnect probe and the second-connection probe | `loading.js:4948`, `:5116` | legitimate, once per reconnect: they ask only that the session exists |

Not a progress request, left as it is: the net report every 1.5 s (`net-report.js:31`, `:427`) carries the phase, the
buffer and the link reading the proxy's adaptive quality and encoder plan work from; it is the channel that states
the phases, not a poll to remove here.

## The two repositories and the order

Rules read: `../AGENTS.md`, "Process" 3: «A server change needing a new proxy answer merges after the add-on release
carrying that proxy»; "Process" 10 (the release App); "Product rules": «the deployment is one proxy and one server.
Update them together, add no compatibility for earlier contracts, remove obsolete contract handling when the paired
change ships»; `server/AGENTS.md` (a changeset per pull request, `- **Fix**: ...`; the application state machine is
not touched: no state or transition is added to `app-state.js`). The page's behaviour changes, so the server has its own
OpenSpec change (`../AGENTS.md`, "Process" 1).

Order:
1. Proxy pull request: the phase rule, the stored result, the two messages, the contract documents. Merged, released, and
   the add-on release that carries it installed on the host.
2. Server pull request (after 1): the page receives the two messages and the keepalive is removed. Merged and released;
   the server image installed through infra.

What a page does against a proxy at each step, and what this means. Between 1 and 2 the deployed page is the old one:
its keepalive still asks, the proxy answers the cheap fields (no forecast outside waiting), the old page ignores both
messages (`webrtc-proxy.js:1040`), and nothing the page reads has changed. After 2 the page and the proxy are the pair.
A new page against the old proxy would never learn the quality request (no push, no poll), which is why the rules put the
server second; there is no fallback in the page for it, by the rule that adds no compatibility for earlier contracts. The
proxy keeps the progress route (the start and the probe use it); nothing in it is removed.

Contract change, in the words of the rules: new messages `viewing-advice` and `session-gone`, proxy to browser; fields
above; the progress answer outside waiting carries `reason: "viewer-not-waiting"` and `outputMbps: null`. Obsolete handling
removed in the paired change: the page's keepalive and `SESSION_EVENTS.PROGRESS`; nothing in the proxy becomes obsolete.

## Rejected

1. Hold the request that arrives during a run and answer it with the run's result (one shared promise). The
   request would wait the run's whole length and the earlier design of the browser demand schedule rejected
   sharing for the page's loops (`openspec/changes/browser-demand-schedule/design.md`, D3 item (a)); the
   owner's words are «говорим серверу ждать».
2. Answer `503` with `Retry-After`, or `202`. A progress answer that is not 2xx is dropped whole by the page
   (`torrent-session.js:1565`, `noteProgressUnreadable`) and its `state` and `inputBytes` are lost.
3. `playbackReadiness: null`. The page reads it as wait, but its waiting model forgets what it held
   (`public/domain/waiting-model.js:12-16`).
4. A maximum age on a kept result. No number is measured: the wait the forecast states and the marks decide.
   If the field shows a kept result untrue in a way no mark names, the log's end line names it and the fix is
   a mark.
5. Marks that are only the buffer, the position and the prepared segments (no source pieces). Replayed: 386
   served pairs, 3 of them released 0.5 to 3.5 s late; with the source pieces added: 251 served, 0 late. The
   difference is the cost of reading the statistics on every request, which costs the torrent thread, not the
   main thread that the 76% of the window is spent on.
6. Serve the kept `ready: true` result, or a result with no stated wait. A viewer released on a stale "ready"
   is worse than a wait, and a result with no stated wait has no horizon of its own.
7. One state per output, for all viewers. A forecast reads one viewer's report, position, buffer and subtitle
   (`ViewerRequests.js:959`, `:1196-1199`, `:1243`).
8. A `Map` in `ViewerRequests`. It would need its own hooks for departures; `ViewerPlaybackState` has the key,
   the hooks and their tests (`viewer-playback-state.test.js`).
9. A time limit that ends a run. No number is measured.
10. Interrupting the old run when a new action arrives. The forecast cannot be interrupted, and the awaits
    already stop a run that has lost its action.

## Measurements

Scripts are throwaway (not committed); method stated so the test writer can repeat it.

**Overlaps.** Each `readiness parts <session> consumer=<id>: … in all <n>ms` line is a run that ended at the
line's time; two overlap when their intervals cross and session and consumer are equal; per file (a window copied
twice counts twice): 12,142 runs; 189 (1.6%) overlap; of the 391 that took 1 s or more, 82 (21%). The
`v2.108.19` window: 44 runs in 253 s, 2 overlap.

**Replay.** From every `playback readiness <session> consumer=<id> {json}` line of the copied logs that parses
(3,175 answers, 299 session-and-consumer sequences, 2,876 consecutive pairs; a line the logger truncated is
dropped; copies of one window are counted once). The log writes that line only when the reason, the
unavailable input, the browser evidence or the demand changed (`ViewerRequests.js:1322`), so two logged
answers are not two consecutive runs. For each pair whose first answer is not ready with a finite stated wait
(1,127 of the 2,876; 901 more have a null wait and 848 follow a ready answer), the rule serves the first
answer when the marks of the two are equal and the gap is shorter than the stated wait:

| Marks compared | Not-ready pairs with a stated wait | Marks changed | Stated wait passed | Served | Served where the next answer was ready |
|---|---|---|---|---|---|
| buffer, position, prepared segments, subtitle | 1,127 | 732 | 9 | 386 | 3 (0.5 to 3.5 s before the stated wait ended) |
| the same plus each source's pieces (planned, without arrival time) and `complete` | 1,127 | 874 | 2 | 251 | 0 |

Of the 99 logged flips from "not ready" to "ready": 18 followed an answer with no stated wait (never kept); of
the 81 with one, 80 had a changed mark (buffer 67, prepared segments 54, source pieces 54, position 13) and
1 had passed its stated wait. Of the 251 served pairs, 29 had a different `reason` in the next answer, all
of them a not-ready reason; the next stated wait differed from the stored one minus the elapsed time by
a median of 0.45 s, p90 56.8 s.

**Replay with the demand (2026-12-20).** The `playback readiness` line carries, since the demand was added, `demand.required[]` (the loader's fragment:
`index`, `state`, `sn`, `source`), `demand.jobs` (counts) and `demand.report` (counts of open and closed requests, the cut); the copied logs have it in 796
consecutive pairs of 14 sequences, of which 776 start not ready with a stated wait (646 are one run, `meta-520-field-20261219T214621Z`: the sample is
poor in other films). The median gap between two logged answers is 1.6 s. Between two such answers the marks changed in: position 1, buffer 32, the loader
fragment 43, the sources' pieces 264, the made pieces 506 (always more, never fewer), the counts of requests 478, the job counts 363.

| Marks compared (served = marks equal and the gap shorter than the stated wait) | Served of 776 | Served where the next answer was ready |
|---|---|---|
| position, buffer, made pieces, sources' pieces, subtitle, loader fragment (every read leaf a mark, production included) | 176 (22.7%) | 0 |
| the same without the made pieces (progress class: append-only) | 498 (64.2%) | 1, of 3.7 s |
| the same with the counts of open and closed requests | 232 (29.9%) | 0 |
| the sources' pieces also left out (a wrong rule: shown to bound it) | 731 (94.2%) | 3, one of 1,679.8 s |

So the sources' pieces stay marks, and the made pieces are progress. The counts of requests are not leaves the forecast reads (it reads the
route and the identity of each open request and, from the closed ones, the newest size of a route), so the range for the share of requests a kept
result can serve in the start wait is **between 30% and 64%** of the requests that follow a not-ready answer with a stated wait; the logs cannot place it
inside that range. The errors of the served remaining wait against a fresh one are p25 -4.5 s, median 4.1 s, p75 19.4 s for the 64% rule (the
forecast's own answers differ by that much from one run to the next). AC-19 measures the number on Home Assistant.

What the replay cannot say: how many runs the rule skips in the field (the unlogged runs between two lines),
and whether a mark the log does not carry (resources, the browser's service samples) would have ended a
service earlier. The first is measured by AC-19.

## What the viewer gets, the cost, and the way back

- The viewer: a request that overlaps a run no longer adds a run behind it; a request during a not-ready wait
  whose marks did not change is answered without the synchronous forecast, so the main thread is free for the
  segment requests in the 51 to 7,023 ms the forecast took in the window. The release comes when a mark
  changes or the stated wait ends, the moment a fresh run would give it (replay: 0 late).
- To build: `beginForecast`, `keptStillTrue`, `finishForecast`, `endForecast` and a map in
  `ViewerPlaybackState`; `services/viewer/stored-forecast.js`; `services/server/forecast-stub.js`; a wrapper
  and a replaced `predict` call in `ViewerRequests`; four log lines; five documents.
- To maintain: one state with three values, the existing hooks, and the list of marks: a new `input` field
  is a mark unless listed as noise.
- Undo: the wrapper calls `#playbackReadinessFor` and `predict` directly again; the state is memory only.

## Documents

- `docs/first-frame-wait-model.md`: the row P14 of section 3.4 and of the observability table (what begins and
  ends a run, what a request finds, `outcome: "forecast-running"`); R2 says what the code does: a request answered from the kept result still
  reads the source statistics, adds the link and source rate readings and builds the input, and skips only the synchronous forecast
  (`ViewerRequests.js:1385-1396`); a viewer who is not waiting gets the stub and none of it.
- `docs/browser-proxy-contract.md`: the progress row (the three answers, `stored`) and the `reason` row.
- `docs/playback-start-forecast.md:420`: "The forecast is answered on every progress poll of a waiting
  viewer" becomes the rule of this change, with the marks and the noise.
- `docs/layout.md`, `services/viewer/`: `ViewerPlaybackState` keeps the run and the finished result;
  `stored-forecast.js`.
- `docs/logs.md`: a section "Forecast run lines" with the four lines and how to read a run or a service that
  shows the first line and never the second.
- The header of `ViewerPlaybackState.js`: its fact list gains the run, the kept result and the last advice sent.
- `docs/browser-proxy-contract.md` also gains the section "Viewing advice and session end" and the phase rule; the header of
  `services/transport/data-channel-handler.js` lists the two messages.

## Assumptions to confirm, and the server

0. The `viewer-not-waiting` text is a name the owner may change before the tests are written.
   The phase can be one report old (the page reports on every change; a lost report is repaired by the next one, `REPORT_INTERVAL_MS`).
   The first forecast of a new waiting phase reads the readings the previous waiting phase left in `measurement`; whether they
   should be cleared at the transition is not measured and is checked in the HA field check (the first `readiness parts`
   after a seek).

1. «Прокси хранит готовый результат» is kept for a not-ready answer with a stated wait only (Rejected 6). A
   `ready: true` answer is computed anew: after it the page stops its start wait, and the later requests
   (keepalive, seek hold) are not the cost.
2. The state is the viewer's session on an output, in `ViewerPlaybackState` («слой с информацией о конкретном
   просмотре»), not the output for all viewers (Rejected 7).
3. The served answer's `reason` may be older than a fresh one: 29 of 251 replayed pairs, always between two
   not-ready reasons. The page waits in both.
4. Server, for the forecast state alone, no change is needed (the paired server change is for the keepalive, `proxy-advice-replaces-keepalive`; the disk figures need none, since the page reads none). The page shows "Required playback measurements are unavailable" for a reason it
   has no text for (`public/domain/waiting-text.js:265-286`): a line for `forecast-running` is the owner's
   wording decision; if made, it merges after the add-on release that carries this proxy (`../AGENTS.md`,
   "Process" rule 3), as in `forecast-shared-resources/tasks.md` ("Server").
5. The proxy's own forecast and log keep the reason `cushion-exceeds-storage`; only what is sent out changes (the owner: handling of the room is the proxy's task).
6. A viewer that is already watching is refused and moved like any other (the owner, by the coordinator, 2026-12-20); no case keeps the reason `download-slower-than-playback`.
