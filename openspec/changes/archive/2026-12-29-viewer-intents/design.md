# Design: The viewer's intents as facts of one store (proxy)

The design of the whole is `meta/research/event-system-design-2026-12-24-ttv574.md` ("the design"). This file holds what it leaves
open for stage 3, what the code contradicts, and what both repositories share. The page's state machine is in the change of the same name in
the server repository. Code anchors: proxy `e34328aa`, server `034271b9`.

## Facts and events the contract gains

`viewer.sync` and `viewing.sync` have had no shipped reader or writer until now, so closing a schema further breaks nobody. An object fact is
one field: it is replaced whole.

| Where | Form |
|---|---|
| `viewing.sync.values.seekAnswer.reason` | `enum: ["failed"]` in place of a free name; present only with `adopted: false`. The only cause is an exception in the adoption; its text is in the proxy's log |
| `viewer.sync.values.picture` | `{ mode, height?, visible? }`: `mode` `auto` or `manual`; `height` the step on screen, integer from 1; `visible` `{ width, height }` in physical pixels, integers from 1 |
| `viewer.sync.values.subtitles` | `{ off: true }`, or `{ fileIndex, trackIndex }` with `trackIndex` null for a file beside the video |
| `viewer.sync.values.report` | the table below, in place of `{ seekId, positionSeconds }` |
| event `link.sample`, page to proxy, message of `dataChannel` | `{ mbps, medianMbps, startedAt, completedAt, clockEpoch }`: numbers from 0; `medianMbps` null before the window has enough samples. No `subject`, no `causationid` |

`report`, closed. Required: `seekId`, `positionSeconds`, `playing`, `waiting`.

| Optional fields | From today's `net-report` |
|---|---|
| `sessionId` (`name`) | was the route's `:id`; absent for a file played without an output |
| `onScreen`, `inPictureInPicture` | same |
| `bufferedAheadSec`, `bufferLimitSeconds`, `bufferedRanges` | same; at most 256 ranges for a track, the number the proxy cuts to today (`Viewer.js`, `slice(0, 256)`) |
| `captureClockEpoch`, `captureStartedAtBrowser`, `captureCompletedAtBrowser` | same |
| `appendEpoch`, `appendSnapshotAt`, `appendService`, `fragmentService` | same fields as `appendServiceSnapshot` and `fragmentServiceSnapshot` read (`Viewer.js:117`, `:152`); at most `MAX_REPORT_SAMPLES` = 128 (chosen) in each `samples` |
| `requestDemand` | same fields as `requestDemandSnapshot` reads (`request-demand.js:115`), without its `epoch`: it is in the same field as the capture. At most 64 entries in a list, as today (`MAX_ENTRIES`). A `oneOf` of the forms `available: true` and `available: false`, in this order (below) |

Gone: `generation`, `captureEpoch`, `captureEpochStartedAtBrowser`, `captureRevision`, `appendEpochStartedAt`, `consumerId` (it is the sender),
`qualityMode`, `playingHeight`, `visiblePicture` (now `picture`), `linkMbps` and all `linkSample*` (now `link.sample`).

**The order of the two forms of `requestDemand`.** `replica.js` takes the reason of a refusal from the first error of the validator (`firstError` in `scripts/build-contract-validators.mjs`), and Ajv lists the errors of a
`oneOf` in the order of its branches. Measured with the Ajv of this repository: for a list above its bound the first error is `maxItems` (reason `size`) with `available: true` first, and `required` (reason `schema`) with
`available: false` first. The `description` of the schema says that the order matters.

**Size.** A store holds at most 258 048 bytes (`MAX_MESSAGE_BYTES` 262 144 less `RESERVED_BYTES` 4 096, `contract/replica.js`). Over the 141 845
lines `net-report body=<n> bytes` of our kept logs, a body has at least 365, in the middle 1 855 and at most 60 274 bytes. The bounds of
the lists do not add up to less than the store, so the page has a second form for a report that `set` leaves out (server change).

**`soundtrack` is not added.** The design lists it, but what the proxy keeps in `viewer.audio` is the soundtrack it sends: it is written by the
start, by the `warm` route after the proxy's own choice of copy or AAC, and by the first segment the player takes (`Renditions.js:2120-2130`).
A fact of the page would be a second writer of that. The page's wish is part of the two questions that need an answer, the start and `warm`,
which stay HTTP. The fact comes when something reads it.

**Versions.** The change of `contract/` has contract changesets, `minor`. From 0.2.0, the version of torrent-tv/meta#596, they give 0.3.0, published before the proxy by the
same workflow run. The server takes it, read from npm and not from this file.

## `services/viewer/ViewerStores.js`

`services/viewer/**` imports nothing above itself (`biome.json`), so `server.js` hands in `createReader`, `createWriter` and the logger.

```js
createViewerStores({ createReader, createWriter, log, now, intents })
  receive(connection, event)   // a `viewer.sync` or `viewing.sync` event that `read` returned
  disconnected(connection)     // that channel has closed
  viewerHasGone(viewerId)      // the last connection of the viewer has closed
```

1. `connection` is `{ send({ type, subject, data }), close() }`, made once for a channel in `data-channel-handler.js` and handed over with every
   event of it: `replica.js` keeps its open questions by that object. `close` closes the peer connection, by the handler's option
   `closeConnection(sessionId)`, with the id `handleChannel` was given. The first store event of a connection attaches it: `reader.connected(connection)` and the same for the
   writer, before `receive`. `reader.receive` drops an event of a connection it does not know (`replica.js:446`), so without that call no seek is ever read.
2. For each viewer: one reader of `viewer.sync`, one writer of `viewing.sync` for the reader's present `subject`, and the id of the last seek acted on. The
   writer's first fact is `viewing`, that subject. Another subject (another file, or a page that began again) gets a new writer; the old one is detached.
3. One `onChange` is one call of the page (rule 9 of `replica.js`), so `file`, `seek` and `report` are read together, in this order:
   1. `seek` with an id other than the last one, with `file`: `intents.adoptSeek`, then the steps 2 to 4, then `seekAnswer`;
   2. `picture`, if it changed or a report is acted on in this change: `intents.picture`. A step stated before its output exists has no effect then, and its value does not change afterwards; so each report states it again;
   3. `report`, if it names the adopted seek, and it changed or that seek is adopted by this change: `intents.report`. If it names another, nothing: that seek was refused, or its own change places the viewer;
   4. `subtitles`, if it changed or a seek was adopted for a new file: `intents.subtitles`.

   **An effect that throws.** Each call of the steps 2 to 4 is guarded by itself. Without that the exception ends `onChange` before `seekAnswer` is written (`replica.js:331-337` catches it and only logs), and
   the page waits its 60 s for an answer. The guard writes `[viewing] fact failed fact=<picture|report|subtitles> viewer=<id> error=<text>`, the text escaped, and the next step runs. `seekAnswer` is written with
   `adopted: true`: file and place are adopted, and that is all it says. The fact is not tried again until it changes; the picture is, with the next report that is acted on. What an effect starts and does not wait for (`quality.noteViewerReported`) is
   not in the guard: its rejection is logged by the process, as today (`bin/cli.js:62`).

4. `paused` is read by the adoption, for a viewer without a report of this seek. Afterwards `playing` and `waiting` of `report` say it.
   An unstated `paused` leaves the phase as it was, and a new viewer waits; neither the adoption nor a session start sets `phaseSeekId`, so the forecast is needed until the first report of the seek.

**The end of the two stores.** The design keeps them 30 minutes after the last connection (`DEFAULT_SESSION_TTL_MS`, now `wire-outputs.js:109`). The code
removes the viewer at that moment (`Viewers.hasGone`, by `OutputLifecycle.viewerHasGone`), and `onChange` is not called when a reconnect
brings nothing new. A kept replica would so leave a returned viewer without a place, and a kept `seekAnswer` would tell the page the opposite. The stores
therefore end with the viewer. A returning viewer is met like the viewer of a restarted process: the replica starts empty and the
last seek and report place them. It costs one first synchronization for each reconnect. While any connection carries the viewer (the page's
second connection beside a silent one, a rebuilt control connection), both stores stay.

## Who is on a connection

The message `viewer` goes. The `source` of the first valid event on a peer connection is its sender already (`peer.sender`), and names the
viewer: `/viewers/<id>`. The page sends `link.report` on both connections every 500 ms (`PROBE_ECHO_MS`), so each is named within that time,
and earlier by its first request. `onViewerPresent`, `viewersOnConnection` and `onViewerGone` keep their meaning. The messages that stay in
the old form until stage 4 go to the channel that event came on.

## `adoptSeek(viewerId, { file, seek, paused, report })`, in `services/server/ViewerRequests.js`

It takes the place of `requestSeek` (`:692-757`) and is synchronous.

1. `viewers.present`; `viewers.selectsFile` if the file is another one. The source registry is not asked: after a restart the
   seek comes before the page has registered the source again.
2. `viewer.moveTo(position)`, by the table below. `viewer.seek = { id, answeredAt }`. `Viewer` keeps with it the key of the source the viewer is on when it is written, and `viewer.seek` reads as null while they are on another one, so every reader has the rule and none repeats it; `assignments.forgetGiven()`: the addresses given for the left place go,
   the output chosen for each height and the responses being sent stay.
3. For each output the viewer has: `outputs.touch`; for the picture also the wait snapshot of `#beginSeekWait`, with the seek's id in its name.
   `invalidateWaits` is not called.
4. `planEncodersSoon()`. The pass runs in the next microtask (`EncodeRuns.js:696`), before a message of the page can answer.
5. Return `{ adopted: true }`. An exception is caught in `ViewerStores`, which writes `adopted: false` with `failed`. That id is not tried again.

| The change brings | The viewer stands at | `from=` |
|---|---|---|
| a seek, and a report that names it | the report's position | `report` |
| a seek, and a report that names another one | the seek's position; position and buffer of the report are not used | `seek` |
| a seek and no report | the seek's position | `seek` |
| a report that names the adopted seek | the report's position (`Viewer.report`) | no line |
| a report that names another than the adopted one | where they stood | no line |

A session start places nobody by a position of its own: `createOrGetSession` reads the viewer's record when it begins and again in `claim`, after
the allocation. A seek adopted between the two is so taken without another message. A start for a viewer who has no adopted seek in that file
is answered 409 `{ code: "REQUEST_OBSOLETE", canRetry: false }`, the form of POST `subtitles` today; the page sends none (rule 1 of the design).

POST `playback-plan` also places the viewer today (`positionSeconds`, `wantsToPlay`, `selectsFile`), which the issue does not name. All
three go from it: file, place and phase each have one writer, the store.

A start states nothing of the link and of the buffer either. The call of `viewer.report` in `createOrGetSession` (`ViewerRequests.js:555`) goes whole, with `viewerLinkMbps`, `linkSampleMbps`, `linkSampleAt`,
`linkSampleAgeMs`, `bufferedAheadSec` and `bufferLimitSeconds` of the body. The report has one writer, the store: after a restart the page's last report is there before the start, and the start, which always says
`bufferedAheadSec: 0`, would empty its buffer and make its capture unknown. The output is judged by `viewer.linkReading()?.linkMbps`. The forecast reads `bufferLimitSeconds` only with a valid capture (`:1539`), which a start never had.

## Which request made an entry

`Assignments` keeps one map for given addresses, address to `{ outputKey, requestIds: Set }`, beside `#chosen` and `#accepted`, which stay. `forgetGiven()` empties that map alone, for a seek; `clear()` empties all
three and stays with the departure of the viewer (`Viewer.js:942`). `heldKeys` is the chosen outputs, those of responses being sent and those of present entries.
An entry with 64 ids gives them up at the next one and stands until a seek, so a page that repeats one address does not grow it.
The field is not called `requests`: `webtorrent-internals-boundary` refuses every read of `.requests` in `services/` outside the WebTorrent adapter.

1. The routes read `x-ttv-forwarded-request-id` (`loopback-forward.js:76`) and hand it on, as the last argument, to `noteGivenOutput`, which asks
   `isRequestOpen(id)` first: a request cancelled while its output was being resolved makes no entry. The question is the handler's method; it reaches
   `viewerRelationsFor(viewers, { isRequestOpen })` through `startProxyServer` and `wireOutputs({ isRequestOpen })`. Without it every request is open.
2. `data-channel-handler.js` keeps the ids of its open requests in one set and tells `onRequestCancelled(viewerId, requestId)` of every `http.cancel`,
   also of a request it has answered completely and forgotten. Only the entries of the sender's viewer change.
3. A request without that header (plain HTTP on the host) is open and makes an entry without a name, which lives until the next adoption.
4. A response being sent holds its output as today (`accept`, `release`). `ACCEPT_WINDOW_MS`, `#leftAt` and the pruning of left viewings in `heldKeys` go.

A held request (`transcode-session-files.js`, `holdUntilAnswered`) ends by its file, by an answer of its output, or when its requester has
gone, which the cancellation causes. `waitEpoch`, `seekEpoch`, `requestStillWanted` and the ending at `:332` go. `invalidateWaits` stays for its other
callers and only wakes: the request then looks at its output again.

The result `superseded` itself stays, with its answer 409 `request-obsolete` (`transcode-session-files.js:152-166`): `SegmentServing.js:704-706` gives it for a segment that is in nobody's zone of
the map. That is a question of the map, not of the seek a request was made under.

## Where `generation` was

| Where | Now |
|---|---|
| `Viewer.phaseGeneration`, `forecastNeeded(generation)` | `phaseSeekId`: the seek that the last report named |
| run and kept result of the forecast (`ViewerPlaybackState.js:85-175`) | keyed by the seek id the viewer had when the request came; the end cause `generation` is `seek` |
| `isOfAnEarlierViewing`, `isOfThisViewing` | gone: `ViewerStores` hands on only a report of the adopted seek |
| the order of captures in `Viewer.report` | gone: `report` is one field, a later value replaces an earlier one |
| `browserCaptureOf` (`Viewer.js:57-81`) | a capture is valid with a `seekId`, a text that is not empty, where it needed a whole number. The forecast takes a capture only if its `seekId` is its own (`ViewerRequests.js:1305`), so without this no forecast has a buffer |
| `actionIdOf`, `unknownCapture`, `actionIsCurrent` (`ViewerRequests.js:118`, `:122`, `:1285`), `openingFor` (`ViewerPlaybackState.js:361`) | the same: the id of a seek is a text, compared for equality, and null only without a seek. With `Number.isSafeInteger` left in them every action would be null, and the support of a completion, which belongs to one action, would never be said |
| progress request | carries none. Its answer has `seekId`, the seek it was calculated for, or null. If a seek is adopted meanwhile the answer goes out with the old id and the page drops it. 409 `superseded` and `saysRefusal` go; 409 `no-capacity` stays |
| `startsWaiting`, wait of a segment (`Viewer.#waitsFor`) | the seek id the viewer had when the request came |
| `loaderFragmentOf`, `currentViewing` (`request-demand.js:286-317`) | gone: media paths have no number. A seek stops the loader and cancels, and the page closes a cancelled request in its list in the same step, so every media request of a report belongs to its `seekId`. A report that names another seek gives no demand |
| wait ids | `<source>:<file>:<seek id>` |
| `frameScopeOf`, `projectFrameForecast` (`frame-forecast.js`) | the scope of a scoped request keeps the viewer's adopted seek id when the request came, and is current while that id is the same; `frameForecast` answers `seekId` where it had `generation`. The query keeps `frameAction`, `frameRevision` and `frameRequest` |
| `files`, `stats` of a source | carry no number. They are asked before and after a file is chosen, and before it there is no seek. The snapshot is kept by viewer, source and file; the first adoption for that file takes it over, and drops the others |

## The trace of the first frame

torrent-tv/meta#596 (commit `58b3e270`, line numbers of this section are its own) put `generation` into the context of its opt-in trace and orders the demands of a page by it. This is what stands there after the rebase.

**The context.** `x-ttv-actual-context` holds exactly `page`, `action`, `revision`, `consumer`, `seekId`, `request`. `seekId` is always there: the id of the seek present in the page's store when the request is
made, or null while no file is open. A media request sent again on another connection keeps the context it was first sent with, under a new `request`. A context without the field, with a number in it or with `generation` is refused like any malformed one: evidence is lost, the request is not changed.

**Who compares.** `viewer.seek` is the fact, `adoptSeek` its one writer. The trace asks for it at the two moments below and keeps no copy. The comparison is equality alone; ids say nothing of which seek was first.

1. *A request arrives* (`traceOwnershipOf`, then `SourceWaitTrace.remember`; for POST `sources` both run after the registration).

   | The viewer's adopted seek in this source | `seekId` of the context | What the trace does |
   |---|---|---|
   | none | null or any id | the action is a demand of the source. Nothing was adopted that it could have left; the adoption corrects it (2) |
   | `a` | `a` | a demand, as today. Demands of other actions of the same page and consumer whose `seekId` is not `a` are detached: only those of null are left by then |
   | `a` | another id, or null | the request's `identity` record alone, with the `seekId` it stated. No demand, no `source` or `file` record, no `loss`; a demand that stands is not touched |

   The third row holds a request of a seek that was left and one that came before the adoption of its own seek. Without an order the proxy cannot tell them apart, and it does not have to: both were sent, and
   neither is work for the place the viewer is at. File, source and output of such a request are not compared with the viewer's selection, which belongs to another seek. The consumer, the presence of the
   viewer and the viewer a registration began with are checked first, for every row, as today.
2. *A seek is adopted.* `adoptSeek` calls its host's `onSeekAdopted` directly after it has written `viewer.seek` and before `planEncodersSoon()`; `server.js` gives `waitTrace.pruneViewers(viewers)`. The event `change`
   is no replacement: `selectsFile` sends it before the seek is written. `pruneViewers` gets one more reason to detach: `seekId` is not null, the viewer has an adopted seek, and they differ. A failure in the trace
   ends in the trace, with `loss` `unavailable`: an exception here would make `ViewerStores` answer `failed` for a seek the viewer has.

**An action whose seek is left while it runs.** Its dependencies on running jobs are detached, in the proxy and by `onDetach` in the worker. The jobs go on, for others too, and are never cancelled by it. Its requests are answered.
Its own end (`superseded`, or a higher `revision` of the same action) is written by the page. A page action can go on over two seeks (`loading.js`, `#beginFrameAction`, keeps the id of an unfinished seek within one gesture and raises
`revision`; a new gesture is a new action): it is detached at the adoption and attached again, with its new revision, by its first request of the new seek.

**A demand made before the first seek** has null and stays over the first adoption: it left nothing. The page knows the files of a `.torrent` from its bytes (`loading.js`, `#processPlayback`) and writes the seek right after the registration, so the opening can still wait for the
acquisition then. It goes when another action of that page asks under the adopted seek (row 2 of the table).

**What is lost.** A request that overtakes the adoption of a second or later seek in the same source makes no demand; the next request of that seek does. The session start, the player's loader and each reconnect wait for the
answer (`whenAnswered`, `untilAnswered` of the page), so what can be early is a read that starts no encoder: the plan, `files`, `stats`. A reader sees it: an
`identity` with the request and its `seekId`, and none with `source` after it. Holding such contexts until their seek comes was considered and left out: it needs a second list with its own bound, since nothing
says of an id that never comes that it was left.

**The records.** `contract/actual-trace.js`:

1. `CONTEXT` has `seekId` in place of `generation`; its check is null or an opaque text.
2. `identity`: `seekId` in place of `generation`, optional, null or an opaque text. It leaves `RELATIONS`: it does not make a record an identity by itself and is no value of `relation`.
3. `clock`: `seekId` in place of `generation`, required, null or an opaque text. `epoch` stays: it names the origin of a process's clock and orders nothing of the viewer.
4. The join of a clock with its request compares page, action, revision, `seekId` and request; an `identity` without `seekId` counts as null.

The records keep `version: 2`. The number separates them from the records of version 1, which go on beside them. The forms are closed, so a record with `generation` is refused by name, and the page is released together with
the proxy, so a third number would separate nothing. The package goes up by the contract changesets of this change. `asyncapi.json` does not describe the header, and does not change for it.

**`revision` stays.** It counts the attempts of one observed action, in the page that makes them. The proxy compares it with nothing but the `frameRevision` of the same request, for equality. The replay reads the events in the
order of the producer's `sequence` and checks that a retry has a higher `revision`. It places no viewer, chooses no seek and does not say which seek is the present one, so it is not the number the owner's decision removes.

**Code**: `contract/actual-trace.js` as above. `ViewerRequests.traceOwnershipOf`: `generation`, `statedGeneration` and `assignments.accepts` go; after the check of presence a context of another seek than the adopted one returns
`{ viewer, sourceKey, fileIndex: null, outputId: null }`. With `accepts` gone its `?.` would accept every context. `utils/wait-trace.js`: `identify` writes `seekId`; in `remember` both comparisons of
numbers go for the table above, read from `context.scope?.viewer?.seek?.id`; `pruneViewers` as in 2. `ViewerRequests.adoptSeek`, `wire-outputs.js`, `server.js`: `onSeekAdopted`, passed as `onLeftWaiting` is.
`routes/api/sources/post.js`: `sourceRegistered` first, then `associateWaitTrace(req, sourceKey, viewer)`. `routes/api/playback-plan/post.js` selects nothing any more, so it loses `associateWaitTrace`, and with it goes its
exception in the `preHandler` hook (`utils/wait-trace.js:365`): the plan is read like every other request. `services/torrent/worker/` does not change: it hands the context on whole.

**Existing tests.** A number in a context, an `identity` or a `clock` becomes the id of a seek, null where it was 0; a query and a body carry none. Beyond that form:

| Test | Now |
|---|---|
| `actual-action-trace-review`: "the real seek route adopts a raised generation …" | the same through the real `adoptSeek`: a viewer at seek `a`, a crossed request of `b`, the adoption of `b`, a request of `b`. With and without a trace the same place, seek and answers. Both requests have an `identity` with `b`; only the second is a demand |
| "an actual seek cannot attribute evidence to another present consumer" | a request that states consumer `viewer-a` with a context of `viewer-b` leaves no `identity`; the adopted seek of neither viewer changes |
| "real viewer ownership rejects … expired generation …" | the source, the file and the output that contradict the adopted seek's selection are refused as before. The query with another number goes: a request states no seek. The expired number becomes a left seek: owned, without file and output, no demand |
| "a crossed retired request cannot replace current action demand" | the viewer has seek `b`; a request of `b`, then one of `a`, then one of null: the demand is that of `b` alone |
| "same-source playback plan chooses a different file …" | the plan changes no selection; the file is chosen by `adoptSeek` before it. The plan's `identity` has the request, and one has file 1 |
| "malformed diagnostic fields …", "malformed ownership scalars …" | `generation` of the body is not read; the malformed value stays in `fileIndex`, which is compared only where the viewer has a file. So the viewer of both has one selected in that source before the request, and the context is refused as before |
| "reused request names cannot join …", "clock replay joins …", `actual-action-trace`: "proxy hooks bind reused request names …" | two ids and null in place of the two numbers: a clock of one seek does not join a request of another |
| `actual-action-trace-boundaries`: "actual record identity and aggregate …" | `seekId` of 128 characters in the oversized record |
| imports of `actual-action-trace-review` | the seek route and `acceptsGeneration` go, with `acceptsGeneration` of the scene's host |
| `data-channel-viewer-lifecycle`: "actual context membership …" | no message `viewer`: the request's own `source` names the viewer, and the local context has that id as its consumer |
| `data-channel-body-room` (torrent-tv/meta#588): "a connection of … that the transport no longer knows …" | every event names the viewer, so the rows with and without a named viewer are one: one channel, two channels |

New tests: the scenarios of `specs/first-frame-action-trace/spec.md` marked AC 3.2.

## The effects of a report

`createViewerIntents({ outputs, viewers, renditions, quality, viewerRequests, planSoon, segmentAt })` in `services/server/viewer-intents.js` gives `adoptSeek(viewerId, change, arrivedAt)`, `picture(viewerId, picture)`,
`report(viewerId, report, receivedAt)`, `subtitles(viewerId, choice)` and `linkSample(viewerId, sample)`; the module also exports `movedForThePlan(was, now, output, segmentAt)`. A fact of a viewer who is not here makes no viewer and has no effect.

What the route `net-report` does moves to `services/server/viewer-intents.js` (`intents.report`), in today's order, for a report with `sessionId`:
`recordViewerReport`; `movedForThePlan` (moves there from the route) and `planEncodersSoon`; `renditions.noteViewerReported`;
`quality.noteViewerReported`. Without `sessionId`, or when that output has gone, it does what `sources/viewer` does: `viewers.reportSource`. `intents.picture` calls
`renditions.viewerPlays` before the report, because the report belongs to the step on screen, and `viewer.noteVisiblePicture`.

`bufferCaptureReceivedAt` pairs the page's clock with the proxy's (`ViewerPlaybackState.noteReport`). It is the time the report arrived, and null for a report that comes with the first synchronization of a
connection: that one may have been written while no connection was open, so its arrival says nothing of its age. `ViewerStores` knows it by `reader.synchronized`, which is false until then
(`replica.js:404-420`), and hands it on with the report. A report that waited for its seek keeps the time of the change that brought it. The time goes on as `recordViewerReport({ outputs, viewers, sessionId, consumerId, report, now, receivedAt })`,
`Viewers.reportSource(consumerId, sourceKey, fileIndex, report, now, receivedAt)` and `Viewer.report(report, now, receivedAt = now)`. `noteReport` leaves out a time that is no number (`ViewerPlaybackState.js:282`), and the next report is a pair again.

`viewer.linkReading()` keeps its names, without `appendEpochStartedAt`, and its captures are without `epoch`, `epochStartedAt` and `revision`. `timestampOffsets` comes from `bufferedRanges.timestampOffsets`. A report replaces
everything in it but the link's fields, which only `linkSample` writes.

## The samples of the link

The handler gives `link.sample` to its option `onLinkSample(viewerId, sample)`, and `bin/cli.js` hands it to `intents.linkSample`, which calls `viewer.linkSample(sample, now)`. That writes `linkMbps` (the median, or this sample
before there is one), `linkSampleMbps`, `linkSampleMeasuredAt`, `linkMeasuredAt` and `linkCapture`. The page sends each sample once, at the end of its transfer; there is nothing to compare it with. A sample is ignored that ends
before it starts, starts before its clock's epoch or carried nothing. For a viewer without a report the record is the one of a report without a capture: nothing buffered, the capture unknown. A sample plans nothing and
judges nothing; the next start, request or report reads it.

**Presence.** A sample is not presence. Who is here is said by the connection: its first valid event, which may be a sample, names the viewer (`onViewerPresent`) before the handler hands that event on, and the end of the last connection lets
them go. `linkSample` writes neither `gone` nor `lastSeenAt`, which nothing reads (three writes in `Viewer.js`, no read).

**Requests.** All fields of the link leave the requests: those of the start ("`adoptSeek`", above), and `linkMbps` and `linkSampleAgeMs` in the queries of GET `files`
(`routes/api/sources/files/get.js:80-84`) and `stats` (`routes/api/sources/stats/get.js:43-47`). `noteWaitFileSnapshot` and `noteWaitSourceSnapshot` lose the two parameters, and `linkMeasurementOf(viewer)` (`ViewerRequests.js:2097`) reads
the viewer's record alone. A query that still has them is answered; they are not read.

**Between two progress requests.** The viewer keeps the last sample, and a progress request adds that one to its trend (`ViewerRequests.js:1297-1300`). An earlier sample of the same interval never enters the trend. It is so today, where a
`net-report` has one sample: 8 of the 62 samples of a measured run were ever held (`openspec/changes/archive/2026-12-25-keep-every-link-reading/design.md` in commit `4425409d`, branch `fix/ttv-263-link-readings`). What is lost:

1. For the forecast's rate nothing that it reads: it takes the last value of the trend alone (`playback-readiness.js:512`, `:3248`).
2. For the support of a completion, observations: a joint window needs a sample of the link that ended in it (`completion-support.js:67`), so windows get longer and fewer.

The forecast does not bear the rule "the last value alone" itself: in that run a sample of 169 KB in 29 ms hid one of 14.7 MB in 13.6 s, and the picture stopped. That is the defect torrent-tv/meta#263 repairs, not by keeping samples but
by `LinkTransfers`, which reads every media transfer from the report's `fragmentService` and `requestDemand`. Those lists bear a report that was replaced before it was read: they hold the last 128 samples, and `operations` counts them all. The largest `operations` seen of one `appendEpoch` is kept: a report without its lists or with smaller totals does not lower it, so no transfer is counted twice.
So stage 3 keeps no list of samples, which would be a second record of the same transfers. `LinkTransfers.noteRequests` gets `report.appendEpoch` where it read
`requestDemand.epoch`: the page writes one value into both (`net-report.js:409`, `:414` of the server repository).

## A subtitle choice that cannot be read

POST `subtitles` answers 409 or 422 today, and the page stops waiting for the subtitle. A fact has no answer of its own, and after a restart it arrives
before the source is registered, when nothing can be checked. So the choice is kept as stated, and the check moves to
`SourcePreparation.subtitleReadyFor`, which is true for a refused choice as for one that was read. Its option `subtitleTracksFor(sourceKey, fileIndex)` gives null before the table of the played file is read, then the tracks with
`declaredIndex` and `isTextBased()`. Until then no choice is refused. Afterwards these are:

1. a track the table does not have or has as no text;
2. a track of another file than the played one;
3. a subtitle file (`trackIndex: null`) that `relatedFilesFor` does not name as one beside the played file.

What the progress answer says does not change: `subtitles` is the term of a track **inside the played file** (`#chosenSubtitleOf`, `ViewerRequests.js:1150`). For case 1 it is `{ fileIndex, trackIndex, ready: true }`. For a subtitle file, beside
the video or not, and for case 2 it is null, and the start does not wait. The page waits for an answer that names its choice only for a track inside the file (`SubtitlePlayback.startSelection` is `none` for a file), and
that wait ends on the first answer after the choice arrived.

## A source that is not registered yet

After a restart the adoption puts the viewer on a source the registry does not have. `SourcePreparation` meets it so:

1. `candidatesFor` gives an empty list for it (`server.js:587-589`) and neither waits nor throws, so the pass goes on to the sources of other viewers.
2. The selected file is read nevertheless. `PreparationReads.inspect` answers `needs-source` (`:82`), and `#read` keeps that as the result, after which the file is never read again. Today that can happen only
   by POST `playback-plan`, which places the viewer before it asks the registry (`routes/api/playback-plan/post.js:40`); with the adoption it is the rule after every restart. So `#read` keeps no result for `needs-source`: the next pass reads again.
3. The next pass has to begin when the source is registered. `selectsSource` tells `#onChange` only of another source key, and here it is the same one. So POST `sources` calls
   `viewers.sourceRegistered(consumerId, sourceKey)`, which marks the viewer present on it as `selectsSource` does and always tells `#onChange`: that plans, and refreshes the preparation. One call for each registration.

`selectsFile` replaces `viewer.source` with `visibleFileIndices: []`; no code edits that array in place, which is what the preparation's cache by the array relies on.

## Log lines

| Line | When |
|---|---|
| `[viewing] seek adopted id=<id> position=<s> from=seek\|report viewer=<id> outputs=<n> ms=<n>` | each adoption; `ms` from the arrival of the message to the answer |
| `[viewing] seek failed id=<id> reason=failed viewer=<id> error=<text>` | an adoption that threw; the text is escaped |
| `[viewing] fact failed fact=<picture\|report\|subtitles> viewer=<id> error=<text>` | the effect of that fact threw; the text is escaped |
| `[sync] …` | as `replica.js` writes them |

`viewer <c> placed on <output> in generation …` becomes `viewer <c> placed on <output> at <s>s`. The page writes `[first-frame-observation] consumer=<c> seek=<id> waitId=<source>:<file>:<seek id> wait=<n> audioReady=true elapsedMs=<ms>`, with the stage
fields of today after it: `seek=` in place of `generation=`, and as `waitId` the exact string under which `ViewerPlaybackState` keeps the wait (`:365`). The pattern in `routes/api/client-logs/post.js` changes with it.

## Order of release

Stage 2 changed the tunnel, so the new server slot waited until the old proxy stopped (archived change `message-contract`, "Order of release"). Stage 3 changes
only the data channel. The old proxy therefore reaches the new slot as in any release, and the slot serves at once.
This follows from `services/instance-role.js:216-228` of the server and is an **assumption** until the run of stage 2 is repeated: both slots on loopback with the
released `tunnel-client.js`, before the server's merge.

1. The proxy is merged. npm gets the contract, then the proxy; the add-on's release follows (15 to 18 minutes on three releases, stage 2). The add-on is not installed.
2. The server is merged, with the contract's version from npm.
3. The host's add-on is updated about 90 s before the new slot serves: the Supervisor (2026.12.2) builds the image, about 90 s (`ha-addon/docs/host-update.md`), while the old add-on runs on, and stops
   it only after that (`supervisor/apps/app.py:1348`, `:1360`). The coordinator takes the moment from the length of the same step in the server's last releases. If the build ends before the slot serves, the
   old page meets the new proxy for that time; if after, the new page meets the old proxy.
4. The host is without a proxy for the restart alone: 3 min 34 s, until the new version has measured the host and opened its tunnel (measured 25 December 2026).

What the viewer sees during the restart, 3 min 34 s:

1. A film that plays in a page opened earlier goes on until the host restarts the proxy. The page plays its buffer, tries to reconnect, and shows the connection-lost screen with Retry.
   Its old code does not work with the new proxy: it has to be reloaded.
2. A page opened from the new slot while the old proxy still runs cannot open a film: that proxy drops `viewer.sync`. Its wait for the seek ends as the server change says, by the restart or by 60 s without an
   answer, with reconnects and then the connection-lost screen. When the new proxy is there, Retry opens the film.

The other order leaves the host without a page that can use it for the length of the server's pipeline, and shortens nothing.

A later change of the proxy's version is the same absence of 3 min 34 s without the change of form. The reconnects of the page end before it (server change,
"Release"); Retry then goes on with the same store, so the new process gets the same seek and the last report.
