# Test plan: the viewer's intents

Issue torrent-tv/meta#574, AC 3.1 and 3.2. Sections 1 to 6 are of the seek from the viewer's store (tasks 1.1 to 1.12), section 7 of the report and the
choices from it (tasks 2.1 to 2.9).

## 1. Scope and risk

| Risk | Weight | Answer |
|---|---|---|
| a seek is lost, or acted on twice, at a reconnect or a restart: the film stands still or jumps back | high | every row of the two tables of the specification, on the real stores, `ViewerRequests` and `Assignments` |
| a held request nobody ends keeps the one fragment load of a track busy | high | the cancellation, in each order against the adoption and the answer |
| the player gets a segment of another output than its header | high | what `Assignments` keeps and lets go of at a seek |
| one viewer's message changes another viewer | high | two viewers of one output |
| a hostile page gives a place, a name or a line of the log it may not give | high | hostile facts, one at a time |
| a forecast of the left place reaches the page as one of the new place | medium | the seek's id in every answer |

Not covered here, because it cannot run on this Mac: the wiring in `server.js` and `bin/cli.js` (an entry point can reach a torrent). AC 3.3 covers it on the host.

## 2. Level and command

Unit tests at `ViewerStores`, `Assignments`, `Viewer` and the routes; above them scenes of the real parts together, with fake data channels, the
page's side as the shipped `contract/replica.js`, a loopback server that holds the real routes, and no encoder. Nothing starts a torrent. One file:

```
node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<name>.test.js
```

The order of events comes from the tests: a promise the test ends, turns of the event loop, a set clock. No test sleeps.

## 3. What the tests call where the design leaves the form open

1. A field that was `generation` is `seekId` and holds the id of a seek, or null: `Viewer.report({ seekId })`, `netReport.bufferCapture.seekId`, the captures in
   `inputCaptures`, `beginForecast(viewer, output, seekId)` with `run.seekId`, `startsWaiting(request, { outputId, segment, seekId })`, `forecastNeeded(seekId)`,
   `phaseSeekId`, `openingFor(viewer, file, seekId)`, `recordWaitSnapshot({ seekId, … })`, `noteFirstFrame({ seekId, … })`, `noteFirstFrameObservation({ seekId, … })`,
   `requestDemand.capture.seekId`. A buffer capture is valid only with one. `linkSampleGeneration` and `requestDemand`'s paths have no successor.
2. A function that took a generation takes its other arguments in the same order, and the id of the request last:
   `noteGivenOutput(consumerId, pictureKey, askedHeight, segmentIndex, outputKey, requestId)`, `noteAnsweredDirectly(sessionId, consumerId, fileName, requestId)`,
   `resolveVariantFile(baseSessionId, height, fileName, consumerId, requestId)`, `stillGivenTo(baseSessionId, height, fileName, consumerId, sessionId)`,
   `givenOutputOf(consumerId, pictureKey, askedHeight, segmentIndex)`, `getSessionProgress(sessionId, consumerId)`.
3. `isRequestOpen(id)` is handed to `wireOutputs({ isRequestOpen })` and `viewerRelationsFor(viewers, { isRequestOpen })`; without it every request is open.
4. `viewer.seek` is null before the first adoption. The action of a forecast is `<source>:<file>:<seek id>`.
5. The data channel handler closes a peer connection through its option `closeConnection(sessionId)`.
6. `actionIdOf`, `actionIsCurrent` and `unknownCapture` of `ViewerRequests.js` compare ids of seeks: an id is a text, and null only without a seek.
7. `new Assignments()` takes no limits. The stores are made by `createViewerStores(…)`; there is no class to construct.

## 4. Scenario to test

Files are of `test/no-torrent/`. A new or changed test that fails before the implementation is marked `todo: "AC 3.2"`.

### `specs/viewer-intents/spec.md`

| Scenario | Test |
|---|---|
| A report of the link names the viewer | `contract-messages-data-channel`: "… names the viewer of its connection when it is the first valid message, once" (each type a page sends) |
| One of two connections closes | `viewer-seek-adoption`: "one of two connections closes …"; `viewer-stores`: "a seek that reaches the proxy on two connections …"; "the newer of two connections closes …"; `data-channel-viewer-lifecycle`: "a viewer whose naming channel closed …" |
| The first event of a connection is a store's | `viewer-stores`: "the first event of a connection is a store's …" |
| Another file | `viewer-seek-adoption`: "another file …"; `viewer-stores`: "another store of the page …"; "the last seek of the store before, in another store …" |
| The viewer leaves and returns | `viewer-seek-adoption`: "the last connection closes and the page returns …"; `viewer-stores`: "a viewer who was let go of and returns …"; "a viewer let go of while their channel is open …" |
| One viewer's messages change nothing of another's | `viewer-seek-adoption`: "one viewer seeks, reports and leaves …"; `viewer-stores`: "one viewer's seek, report, store and departure …"; `viewer-assignments`: "one viewer's cancellation and seek …"; `viewer-left-requests`: "a page cannot take another viewer's entry away …"; the same test for a held request of the other |
| The file was just opened | `viewer-seek-adoption`: "a file just opened …" |
| A session is being allocated | `viewer-seek-adoption`: "a session is being allocated …"; `session-start-after-seek`: "a seek adopted while the output is allocated …" |
| Playing | `viewer-seek-adoption`: "playing …" |
| The output was lost | `viewer-seek-adoption`: "the output was lost …" |
| Made while the page was disconnected | `viewer-seek-adoption`: "made while the page was disconnected …"; `viewer-stores`: "of three seeks made while no connection was open …" |
| A new process | `viewer-seek-adoption`: "a new process …" |
| The source is registered after the adoption | `source-preparation`: "a file of a source that is not registered yet …"; `viewer-source-selection`: "a source registered for a viewer is theirs …"; "… who was on none, or on another, is told once" |
| The adoption throws | `viewer-stores`: "an adoption that throws …"; `viewer-seek-adoption`: "the adoption throws …"; `contract-replica`: the answer's `reason` is `failed` or none |
| Two seeks in a row | `viewer-stores`: "a second seek is adopted after the first …"; `viewer-left-requests`: "a request answered before the seek …" |
| A seek during playback | `viewer-seek-adoption`: "a seek beside a report of the seek before …"; `viewer-stores`: "a report of the seek before, beside a new seek …" |
| A report of the adopted seek | `viewer-seek-adoption`: "a report of the adopted seek moves the viewer …"; `viewer-stores`: "a report is handed on when it names the adopted seek …" |
| A report of a refused seek | `viewer-seek-adoption`: "the adoption throws …"; `viewer-stores`: "a report is handed on when it names the adopted seek …" |
| A start after a seek | `session-start-after-seek`: "a start after a seek opens the output for the place of the seek …"; "a start is no statement of the viewer's phase …" |
| A start without a seek | `session-start-after-seek`: "a start for a viewer … is refused and opens nothing" (six rows); "a viewer who has gone to another file while the output is allocated …" |
| A late request of the left viewing | `viewer-left-requests`: "a late request of the left viewing …" |
| A seek keeps the chosen output | `viewer-assignments`: "a seek takes every address given away …"; `assignments-hold-outputs`: "a response already begun holds its output across a seek …"; `viewer-seek-adoption`: "a seek forgets the addresses given …" |
| Cancelled while its output is being resolved | `viewer-left-requests`: "a request cancelled while its output is being resolved …" (a made segment), "a request for a segment of … that nobody has made …" (a step and a soundtrack; the cancellation and the end of the channel), "a request for … before the proxy waits for it …" (the text of a subtitle file and the plan of a file; both ends); `viewer-assignments`: "a request that is no longer open makes no entry …" |
| Two requests for one address | `viewer-left-requests`: "an address answered twice …"; `one-serving-output-per-height`: "a step's address answered twice …"; `viewer-assignments`: "an address moved to another output …" |
| A seek with a request held | `viewer-left-requests`: "a seek leaves a held request held …", "a request for a segment of …, made before a seek and resolved after it …" (a step and a soundtrack), "a held request of the place left, whose address is then given to another output …"; `segment-waited-for-before-place`: "a request for …, held since before the seek …"; `output-file-wait`: "a wake that brings nothing new …"; `one-serving-output-per-height`: "a held request whose address a seek took away …"; `viewer-states`: "a move lets go of what the player waited for …" |
| Another viewer waits for the same segment | `viewer-left-requests`: "two viewers wait for one segment …" |
| Pause before the first report | `viewer-seek-adoption`: "a file opened …, before the first report …" (paused, not paused, unsaid); "a pause beside a report of the same seek …", "a seek without a word about a pause leaves the phase …"; `progress-forecast-phase`: "a film opened paused gets its forecast …" |
| A seek during the calculation | `progress-forecast-state`: "a seek during a run …", "every answer names its seek …"; `viewer-forecast-parity`: "a seek adopted during the source statistics …", "… the initial rate lookup …" |
| Files read, then a file chosen | `viewer-requests-wait-estimate`: "what was known of a file before the first seek …", "what was known of the files not chosen …"; "only the first seek in a file takes over …", "a viewer who has an output already …"; `viewer-playback-state`: "what the first seek drops …", "an opening is current while …" |

Hostile facts: `viewer-stores` "a page that writes …" has one test for each fact of `viewer.sync` in `helpers/contract-bad-facts.js`, and "a page cannot write into the proxy's store about it"; `viewer-seek-adoption` "a page that writes a
fact it may not write loses its whole connection …" is the same through the data channel. A name that breaks a line of the log: `viewer-seek-adoption`, `session-start-after-seek`, `viewer-stores`.
A capture without the id of a seek: `viewer-states`. A line of the page's log whose seek is no id: `client-logs-route`. Two media requests open on one stream: `request-demand`.

### `specs/message-contract/spec.md`

| Scenario | Test |
|---|---|
| The old message that named the viewer | `contract-messages-data-channel`: "a page's message that is …", the row of the old form |
| The page cancels after the whole answer was sent | `contract-messages-data-channel`: every `http.cancel` is told; `viewer-left-requests`: "a late request of the left viewing …" |

### `specs/playback-start-forecast/spec.md`

The behaviour of these scenarios is as it was, and the seek's id stands where the number stood. Their tests keep their claims in `progress-forecast-state` (a kept result, a seek during a run and after a kept result),
`progress-forecast-phase` and `viewer-forecast-phase` (a seek puts the viewer back in the waiting phase), `viewer-requests-request-demand` and `request-demand` (a stream stopped for a seek, no seek answered, the age of the answer),
`viewer-seek-adoption` "the record of a seek is replaced by the next one …" (the later seek replaces the earlier, a start answers no seek), and `request-demand` and `request-demand-forecast-report` (the sizes of the control answers).

The support of the forecast's completion (torrent-tv/meta#263) belongs to one action, and the action is named by the seek's id. `readiness-completion-support`: "two seeks to one place are two actions …" (no support of
one seek counts for the next), "a report that names the seek before the adopted one cuts no window …", and its tests of a seek that comes while a support is made.

### Without a test here

The wiring in `server.js` and `bin/cli.js`: AC 3.3, on the host. The report, the choices of picture and subtitle and the link sample: section 7.

## 5. Existing tests

Changed in form only (a number becomes a seek's id, `requestSeek` becomes `adoptSeek`, an open follows a seek): every changed file that the table below does not name.

| File | What changes or goes | Why |
|---|---|---|
| `segment-waited-for-before-place` | a request held since before a seek ranks nothing and is not ended; the tests of a request made under a number not yet announced, of an earlier one and of none go | a request carries no number, and a seek ends no held request |
| `viewer-assignments` | the window of a left viewing, the order of numbers and the record of the seek's answer go; cancellation, `forgetGiven` and `isRequestOpen` come | an entry lives with its requests; the record of the answer is `viewer.seek`, tested in `viewer-seek-adoption` |
| `viewer-requests-admission` | an opening places nobody: the viewer stands where the record says | the start no longer states a position |
| `soundtrack-opens-with-session` | the five tests of "whose page stated its position before the open" go | every open now follows a seek, so the other tests of the file are the same case |
| `viewer-source-selection` | a request for the plan changes neither file, place nor phase; a source registered later is told | the store of the viewer is the one writer of these |
| `viewer`, `viewer-states`, `viewer-report-request-demand`, `viewer-forecast-phase` | one test each of a late report of an earlier number goes | `report` is one field: a later value replaces an earlier one. A report of another seek: `viewer-seek-adoption`, `viewer-stores` |
| `request-demand` | two tests of open requests of an earlier viewing go | a path has no number |
| `playback-readiness` | "a media request still open from before a seek is waited for …" goes | the page closes a request in the step that cancels it, so no report of the new seek lists one of the place left; tested on the page |
| `viewer-requests-request-demand` | "… when the seek stated no generation" goes | a seek without an id does not pass the contract |
| `source-stats-route`, `source-files-route` | the malformed number goes; an added one is not read | the requests carry none |
| `progress-route`, `start-timing-log`, `output-allocation-wait`, `client-logs-route` | the query, the body and the line without a number | as above |
| `data-channel-viewer-lifecycle`, `viewing-advice`, `data-channel-tunnel-unseen`, `contract-messages-data-channel` | the first valid event of any type names the viewer | the old message goes |
| `one-serving-output-per-height`, `same-height-switch`, `output-file-wait` | a seek forgets the entries; a wake does not end a request | the two requirements on entries and held requests |
| `frame-forecast-routes` | a seek during a progress read is answered 200 with the seek it was asked under and no `frameForecast`, where it was 409; a scope is current by the viewer's seek, not by the numbers of the source and of the output; the malformed number goes | the requests carry no number, and the page drops an answer that names another seek |
| `held-request-says-why` | its checks wait for an ask made after their own wake, not for a count of asks | the store watches the output's directory, and the system can tell it late that the directory was made: that wakes the request once more, and the count ran ahead of the check |

Deleted files:

| File | Where what it proved is now |
|---|---|
| `held-request-width` | It tested `requestStillWanted`, which goes. A request for what is in nobody's zone: `output-file-wait` "a request for what is in nobody's zone …". Two viewers' places apart: `viewer-left-requests` "two viewers wait for one segment …" and `viewer-seek-adoption` "one viewer seeks, reports and leaves …" |
| `seek-target-not-superseded` | The same function. That a seek refuses no request for its own target, or any other: `segment-waited-for-before-place` "a request for …, held since before the seek …" |
| `seek-frees-the-viewers-requests` | The behaviour is reversed: a held request ends by its cancellation. `viewer-left-requests` "a seek leaves a held request held …"; that the kept request is served: "a held request of the left place gets its file …" |
| `session-start-generation` | A start states nothing. Placement, its line and the escaped name: `session-start-after-seek`. That a start answers no seek: `viewer-seek-adoption` "the record of a seek …" |
| `progress-superseded-log` | The refusal and its line go, and nothing is left of them to prove. An answer names its seek and is not refused: `progress-forecast-state` "every answer names its seek …" |
| `viewing-generations` | `assignments-hold-outputs` has its tests of outputs held by responses and assignments. The refusals of a left viewing go. Two viewers of one output: `viewer-assignments` |

## 6. Exit

1. Before the implementation every marked test fails for the absence of what its scenario names; no unmarked test of the changed files fails.
2. After it the marks are taken off, by the test writer's patch, and every test passes.
3. Then each new or changed test is checked by mutations of the code it covers.

## 7. Report and choices from the viewer's store

### Scope and risk

| Risk | Weight | Answer |
|---|---|---|
| a report is lost, or taken for another seek's: the proxy fills a buffer that is not there, and the film stands still | high | reports of the adopted seek, of the one before and of one not adopted yet, alone and beside a seek |
| the plan does not run at a report, or runs at each | high | piece, phase and neither, on `viewer-intents` and through the store |
| a report written long before it arrived is paired with the time it arrived: the forecast is wrong | high | first synchronization and later ones, up to the window of the support |
| a subtitle that cannot be read holds the start for ever | high | eight choices, before and after the track table is read |
| a report above a bound, or a field of the old form, stops every later report | high | each bound with one entry more; the report before it stays and the next is written |
| one viewer's facts change another viewer | high | two viewers of one output, for each fact |
| an effect that throws takes the seek's answer with it: the page waits its 60 s | high | each of the three effects throws in turn |
| a start empties the buffer that the page's report has just stated | high | a report, then a start that says `bufferedAheadSec: 0` |
| a link sample is lost or counted as a report | medium | samples before a session, twice the same, and beside reports |

### What the tests call where the design leaves the form open

1. `createViewerIntents({ outputs, viewers, renditions, quality, viewerRequests, planSoon, segmentAt })` of `services/server/viewer-intents.js` gives `adoptSeek(viewerId, change)`, `picture(viewerId, picture)`,
   `report(viewerId, report, receivedAt)`, `subtitles(viewerId, choice)` and `linkSample(viewerId, sample)`. The module also exports `movedForThePlan(was, now, output, segmentAt)`.
2. `createViewerStores` calls these. `receivedAt` is its clock `now()`, or null for a first synchronization. A report is handed on when it changed or when the seek it names was adopted; a subtitle choice when it
   changed or when the adopted seek is in another file.
3. `Viewer.report(report, now, receivedAt = now)`, `Viewer.linkSample(sample, now)`, `recordViewerReport({ outputs, viewers, sessionId, consumerId, report, now, receivedAt })`,
   `Viewers.reportSource(consumerId, sourceKey, fileIndex, report, now, receivedAt)`.
4. The data channel handler has the option `onLinkSample(viewerId, sample)`.
5. `new SourcePreparation({ …, subtitleTracksFor(sourceKey, fileIndex) })` gives null before the table is read, then tracks with `declaredIndex` and `isTextBased()`.
6. `linkReading()` keeps its names without `appendEpochStartedAt`, and its captures without `epoch`, `epochStartedAt` and `revision`. `timestampOffsets` comes from `bufferedRanges.timestampOffsets`.
7. `linkSample` ignores a sample that ends before it starts, starts before its clock's epoch, or carried nothing.
8. A list above its bound is refused as `size`. The reason comes from the first error of the validator, so in `requestDemand`, a union, the branch `available: true` stands first; otherwise the reason is `schema`.

### Scenario to test

New or changed tests that fail before this part is implemented are marked `todo: "AC 3.2, report"` or `"AC 3.1, report"`.

| Scenario | Test |
|---|---|
| A report with a session | `viewer-intents`: "a report with a session …", "a report … plans the encoders again / leaves the plan"; `viewer-store-facts`: "a report that names a session …"; `report-replans`; `viewer-intents`: "the first report of a viewer who has no place yet …" |
| A report without a session | `viewer-intents`: "a report …, of a viewer on no output …"; `viewer-store-facts`: "a report without a session …"; `viewer-source-selection`: "a report places and pauses the viewer …" |
| A report of a first synchronization | `viewer-stores`: "a report of a first synchronization …"; `viewer-store-facts`: "a new process gets the phase …"; `readiness-completion-support`: "the viewer keeps when each capture was received …", "a report of a first synchronization, written long before it came …" |
| A seek during playback; a report of the seek before | `viewer-store-facts`: "a report of the seek before …"; `viewer-stores`: "a report of the seek before …", "a report that names a seek not adopted yet …" |
| A later report replaces the earlier whole | `viewer-states`: "a later report replaces the buffer …", "the services of the next report …", "totals that shrink …"; `viewer-report-request-demand`: "a later report replaces the demand …"; "another output starts the totals …" |
| The media transfers of the link, from one report to the next | `viewer-store-facts`: "each fragment the page has loaded is one transfer …", "totals that shrink after a report … bring no transfer a second time" (a report without its lists; one whose totals cannot be, which the contract takes), "the fragments of a page that counts them anew …", "totals that shrink bring no transfer of the report before …"; `progress-forecast-state`: "the transfers start again with another `appendEpoch` …", "the fragments of a report without a valid capture …" |
| The effect of another fact throws | `viewer-stores`: "the effect of the fact … throws …" (picture, report, subtitles); "the line of a fact that failed …" |
| A report that came before its seek | `viewer-stores`: "a report that waited for its seek has the time at which the report arrived …", "a report of a first synchronization that waited for its seek …" |
| A start after the report of a new process | `session-start-after-seek`: "a start after the report of a new process changes nothing of it …"; `viewer-seek-adoption`: "the adoption itself reads no pause …" |
| Order of the facts of one change | `viewer-stores`: "one change is acted on in one order …", "a fact that a change does not bring …"; `viewer-store-facts`: "the step on screen is taken before the report …" |
| Picture | `viewer-intents`: "the picture on screen …", "a viewer who has no output yet …"; "the step on screen is one of the file the viewer is in …" |
| A choice before the source is registered; a track that is no text | `source-preparation`: "…, chosen before the film's track table is read …" (eight choices), "another track chosen in place of one that was read …"; `progress-subtitle-prerequisite`: "a track chosen before the track table is read …" |
| A subtitle file | `progress-subtitle-prerequisite`: "a subtitle file beside the video does not hold the start"; `source-preparation`: the eight choices |
| The question about a chosen subtitle file, with two videos chosen | `source-preparation`: "asking whether a chosen subtitle file is beside the video keeps what was found beside the other chosen videos" |
| Subtitles off | `viewer-store-facts`: "a subtitle is chosen, changed and switched off …"; `viewer-intents`: "a subtitle choice is kept as stated …". The answer: `progress-subtitle-prerequisite`, "subtitles turned off no longer hold ready media" |
| Another file with the choice of the store | `viewer-stores`: "a seek in another file brings the subtitle choice …"; "the same file index in another source …", "the first seek of another store …", "a refused seek in another file …" |
| A sample before a session | `viewer-store-facts`: "a link sample of a viewer without an output …"; `session-start-after-seek`: "a start says nothing of the link …"; "a start on a viewer's behalf …" |
| The files of a source are read | `source-files-route`: "source facts are recorded …"; `source-stats-route`: the three tests of what is recorded (a query that still says the link is not read); `viewer-requests-wait-estimate`: "first-frame outcomes …" (the median and the age of the last sample) |
| Each link sample arrives once | `contract-messages-data-channel`: "each link sample is told once …"; `viewer-states`: "a link sample is the viewer's link reading …" and the three after it |
| One viewer's messages change nothing of another's | `viewer-store-facts`: "report, picture, subtitle and link sample of one viewer …"; `viewer-intents`: "the facts of one viewer …"; `viewer-stores`: "one viewer's seek, report, choices …" |
| The largest report we have seen fits | `contract-replica`: "the largest report we have seen fits …" |
| A report above a bound | `contract-replica`: "a report with … entries in …" (each list); the hostile page: `contract-replica` and `viewer-stores`, the facts of `helpers/contract-bad-facts.js` |
| A field of the old form | `contract-replica`: "a report with …, a field of the old form, is not written"; the hostile page: as above |
| The removed routes | `viewer-store-facts`: "the requests that a fact of the store replaced have no route" |
| A closed request of a route the proxy sizes; a first request has no twin | `request-demand`, `request-demand-forecast-report`: a seek and a report of the page are of kind `other` |

What of a report is no measurement: `viewer-states`, "a capture that names …", "a capture that ends before it starts …", "a buffer limit counts only with a capture", "a range that holds nothing …", "services without …"; the services' time of arrival: "the services have the time …".

Seven hostile cases of `viewer-stores` (picture, subtitles, lists above a bound) also pass before that, where those facts are refused for another reason. The reason is what the same cases of `contract-replica` check, and they fail there.

Marked `todo: "AC 3.2"` until the code is corrected: "totals that shrink after a report …" (two).

### Corrections of review round 1

Marked `todo: "AC 3.2"`; the rows of the table that are not red before the correction are not marked.

| Scenario | Test |
|---|---|
| The step is stated before its output exists | `viewer-store-facts`: "a step stated before its output exists …", "a step stated before that step of its output is opened …" |
| The visible size changes during a session start | `session-start-after-seek`: "a visible size the page states while the output is allocated …"; unmarked: "a start of a viewer who has no visible size …" |
| One address asked for without end | `viewer-assignments`: "an address answered a 65th time …"; unmarked: "an entry of 64 requests ends with their cancellations" |
| A report that is not acted on | `viewer-stores`: "a fact that a change does not bring is not acted on again …" (no picture with it) |
| An id the entry keeps already, at the bound | `viewer-assignments`: "an id that an entry of 64 keeps already …" |
| Line breaks in the viewer or the address of the line | `viewer-assignments`: "the viewer and the address of that line …" |
| A second film before its first seek | `frame-forecast-routes`: "a source registered in place of another …"; unmarked: "a source registered again keeps the seek in it"; `viewer-seek-adoption`: "another source registered: the seek of the first one is not theirs there" |
| Another source registered during playback, and the first again | `viewer-seek-adoption`: "another source registered during playback, and the first again …" |

Without a test: the wiring in `server.js` and `bin/cli.js` (AC 3.3, on the host); documents and the search of AC 3.1 over the code (task 2.9, a command).

### Existing tests

Changed in form only (`epoch`, `captureRevision` and the link fields leave a report, a link reading is a `linkSample`): every changed file that the table does not name.

| File | What goes | Where what it proved is now, or why nothing is |
|---|---|---|
| `subtitle-selection-route` (deleted) | the refusal of an unrelated file and an unknown track by the route | the choice is kept and refused by the read table: `source-preparation`, eight choices. That it is kept: `viewer-intents`, `viewer-store-facts` |
| `viewer-report-request-demand` | a demand of another epoch than its capture's | a demand has no epoch |
| | a report with the identity field of an old page | the contract is closed: `contract-replica`, a field too many |
| | a reordered or duplicate capture | one field holds one report: "a later report replaces the demand …" |
| `viewer-states` | cumulative counters accepted once | split in three: services kept, replaced, and never used when they shrink |
| | invalid samples and samples of an old clock | "a sample whose times cannot be …" |
| | old epochs, duplicate and reordered reports | "a later report replaces the buffer …" |
| | a page that cannot say `waiting` | `waiting` is required: `contract-replica`, "a report without a phase" |
| `request-demand-forecast-report` | identity, another epoch | as above |
| | `seek` and `net-report` as routes the proxy sizes | they are no requests any more: kind `other`, in this file and in `request-demand` |
| `progress-forecast-state` | an open or closed net report, a closed seek | as above; `fragment-far` keeps both tests |
| | an epoch of the samples beside one of the requests; an older snapshot of the services; an older capture of the buffer | `appendEpoch` names both counts; one field holds one report. What is not used is now: totals that shrank, services that cannot be, open bytes without a valid capture |
| `report-replans` | a report that names another seek | `viewer-stores` "a report is handed on when it names the adopted seek …", `viewer-seek-adoption` |
| `viewer-source-selection` | reports through the route `sources/viewer`; a report of another seek without an output | the same through `reportSource` and `viewer-store-facts`; `viewer-stores` as above |
| `readiness-completion-support` | a report the viewer does not use leaves the time of the one before | every report is used: "the viewer keeps when each capture was received …" |
| `source-files-route`, `source-stats-route`, `viewer-requests-wait-estimate` | the link in a query and in the call of a snapshot | the same tests: the viewer's last sample is what a snapshot has |
| `viewing-advice` | an ask judged from a report of the route | the same from a report of the store |

## 8. The trace of the first frame (specification `first-frame-action-trace`, design "The trace of the first frame")

The scenes join the real `ViewerRequests.adoptSeek` (with `onSeekAdopted` on the trace), `SourceWaitTrace` through its hooks, the routes, the
worker's `createSourceAddJobs` and, for the answer to a seek, `createViewerStores`. Marked `todo: "AC 3.2"`: the code takes `generation` and refuses `seekId`.

| Scenario | Test |
|---|---|
| A context of the old form | `actual-action-trace-review`: "a context with generation, without a seek or with a number …" |
| The forms of the records (design, "The records") | `actual-action-trace-review`: "a record names a seek by its id or by null …" |
| A request of the adopted seek | `actual-action-trace-review`: "a request of the adopted seek states it and attaches …", "an action asked under the adopted seek takes over …" |
| A request of a seek that was left | `actual-action-trace-review`: "a request of a left seek, or of none …" (a registration too) |
| A request overtakes the adoption of its seek | `actual-action-trace-review`: "a request that overtakes the adoption of its seek …" |
| A seek is left while its action runs | `actual-action-trace-review`: "an adopted seek detaches the action of the left one before the encoders are planned …", "a seek is answered as adopted when the trace of the one that was left fails …" |
| No seek is adopted yet | `actual-action-trace-review`: "before the first seek …" (two rows) |
| Clocks of two seeks with one request name | `actual-action-trace-review`: "a clock joins the request of its name only under the same seek …" |
| What a change of the viewers detaches, and what it keeps | `actual-action-trace-review`: "before the first seek a demand of a seek stays …", "the demand of a viewer who … is detached …" (gone, another source, replaced, another file) |
| Which demands a request takes over | `actual-action-trace-review`: "before the first seek a later action of a page …", "an action of the adopted seek does not take over from another viewer's …", "two actions of a page under the adopted seek …", "an action asked before the first seek and again under it …" |
| An untraced registration | `actual-action-trace`: "a registration without an actual context has the record that its handler was reached" (passes: the code stands) |
| A request that ended is not open | `data-channel-body-room`: "a request … is not open once its channel has closed" (two rows), "a request of a connection that is gone is not open …", "a request whose body does not have the stated size …" (pass: the code stands) |

Existing tests: the rows of the table of design.md, "Existing tests". Elsewhere in the trace's three files a number became the id of a seek, or null.

| Test | Result before the implementation |
|---|---|
| the rows of the table that state a seek, and the tests with a changed form | marked, fail |
| "malformed diagnostic fields …", "malformed ownership scalars …" | pass: the context is refused today for its form, and afterwards for the value in `fileIndex` |
| "the real worker pool sends late context …", "initial traced pool acquisition …" | pass: the pool hands a context on whole |
| "dependent work has one ordering owner …" | passes: its identities are asserted only as part of incomplete streams |
| `data-channel-body-room`: "a connection of one channel …", "… two channels …" | pass: every event names the viewer already |

"A body refused for want of memory" (`specs/viewer-intents/spec.md`): `data-channel-body-room`, "a request whose body is refused …", refused while it arrives and when it is whole. It passes: the code stands.

"An ordinary request does not depend on free memory" (`specs/request-body-room/spec.md`), both while nothing is free and while another body
was promised all of it, `data-channel-body-room` over the real rule: "a seek and a report of the viewer's store reach it …" (the real
`ViewerStores` and `adoptSeek`; no room is asked) and "a small body of an existing route reaches the local server …".

The wiring of `onSeekAdopted` (design, "Who compares", 2), both marked, fail: `actual-action-trace-review`, "the composed proxy tells of each seek …"
(`wireOutputs` with the fakes of `helpers/manager.js`, the seek adopted over the store) and "the proxy's server hands the trace's pruning …"
(`server.js` read as text, since it cannot be run here; that it runs is AC 3.3, on the host).
