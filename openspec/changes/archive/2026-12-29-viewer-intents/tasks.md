# Tasks: The viewer's intents as facts of one store (proxy)

Issue torrent-tv/meta#574, stage 3. One commit; it builds, runs and passes `bash scripts/check.sh all`.
No test starts a torrent: data channels, local server, source and encoder are fakes. "Design" is `design.md` of this change.

## 1. Seek from the viewer's store (changesets: contract `minor`, proxy `minor`)

- [x] 1.1 `contract/asyncapi.json`: `seekAnswer.reason` as a closed list; run `scripts/build-contract-validators.mjs`. AC 3.2.
- [x] 1.2 `services/viewer/ViewerStores.js` (new), as in Design, "`services/viewer/ViewerStores.js`": `reader.connected` and the writer's before the first `receive` of a connection. AC 3.2.
- [x] 1.3 `services/transport/data-channel-handler.js`: `viewer.sync`, `viewing.sync` in `INBOUND_TYPES`; `legacy: []`; the viewer named by `peer.sender` at the
      first valid event (`viewersOnConnection`, `onViewerPresent`); one connection object for each channel; `onStoreEvent(connection, event)`,
      `onStoreClosed(connection)`, `onRequestCancelled(viewerId, requestId)` for every `http.cancel`; the option `closeConnection(sessionId)`; the method `isRequestOpen(id)`, false at once after a cancellation.
      The connection's `send` has one call for each type, `write("viewer.sync", …)` and `write("viewing.sync", …)`, and picks it by `type`: `contract-document` reads the types a file sends
      from its source and refuses a `write(` without a literal one (`helpers/contract-senders.js`). The header comment (`:23`).
- [x] 1.4 `services/viewer/Assignments.js`: one map with the ids of the requests, in the field `requestIds`; `give(…, requestId)`, `requestCancelled(id)`, `forgetGiven()` for a seek; `clear()` stays for
      the departure, `#chosen` and `#accepted` stay; `highestGiven`, `givenFor`,
      `givenUnderOtherPicture` without a generation. Out: `#leftAt`, `#generation`, `#seekAnswer`, `statedGeneration`, `joinedIn`, `accepts`, `seekAnsweredAt`,
      `acceptWindowMs`. `heldKeys` is the chosen outputs, those of responses being sent and of present entries. The file comment describes the new order.
- [x] 1.5 `services/viewer/Viewer.js`, `Viewers.js`: `seek` `{ id, answeredAt }`; `phaseSeekId`; `forecastNeeded(seekId)`; `startsWaiting` with a seek id;
      `browserCaptureOf` with `seekId` in place of `generation`, or no forecast has a valid capture; `viewer.source.generation` and `report.seek` in `reportSource` go; `isOfAnEarlierViewing`, `isOfThisViewing`, `saysRefusal`, `ACCEPT_WINDOW_MS` go.
- [x] 1.6 `services/viewer/choices.js`: `noteGivenOutput` takes the request's id as its last argument and asks `isRequestOpen`, which `viewerRelationsFor(viewers, { isRequestOpen })` is given by
      `wireOutputs({ isRequestOpen })`; without it every request is open. `generationOfRequest`, `acceptsGeneration` go. The other arguments keep their order everywhere (`test-plan.md`, section 3).
      `services/encode/Renditions.js` (`#givenAndOpenOn`, `#nextSegmentOf`, `stillGivenTo`, `resolveVariantFile`) and `services/server/wire-outputs.js` (`:705-712`) follow.
- [x] 1.7 `services/server/ViewerRequests.js`: `adoptSeek` in place of `requestSeek`; `createOrGetSession` without position and generation, with the 409 of Design; `#joinViewing` keeps
      only its line; `noteAnsweredDirectly` with the request's id; `getSessionProgress` answers `seekId`; `acceptsRequest`, `#refusedAsSuperseded` go; the wait id has the seek's id;
      `actionIdOf`, `unknownCapture`, `actionIsCurrent` (`:118`, `:122`, `:1285`) take a seek's id, a text, in place of a whole number: the support of a completion (`#sayCompletionSupport`) rests on them;
      `noteWaitFileSnapshot`, `noteWaitSourceSnapshot` as in Design, "Where `generation` was".
- [x] 1.7a `services/viewer/SourcePreparation.js` (`#read` keeps no result for `needs-source`), `Viewers.sourceRegistered` (new), `routes/api/sources/post.js` calls it in place of `selectsSource`
      (Design, "A source that is not registered yet"). AC 3.2.
- [x] 1.8 `services/viewer/ViewerPlaybackState.js`, `services/torrent/PlaybackResolution.js`, `services/viewer/PriorityOrchestrator.js` (`:410`), `playback-readiness.js` (`:531`, `:857`),
      `request-demand.js`, `stored-forecast.js` (`:71`): the seek's id in place of `generation`; `loaderFragmentOf` and `demandOfPath` without it.
- [x] 1.9 `services/server/SegmentServing.js`: `waitEpoch`, `seekEpoch`, `requestStillWanted` go; `invalidateWaits` only wakes; the comment at `:728-737` says that since `ea9d1edc` every segment of a
      watched film has at least rank 1, that a request for segment 0 is held, and that the page starts a new track at the playhead. The refusal at `:704-706` stays as it is.
      `transcode-session-files.js`: `statedGenerationOf`, `refusedAsStale` and the ending of a held request at `:324-338` go. The branch at `:152-166`, 409 `request-obsolete`, stays for that refusal;
      its comment says when it comes now: the segment is in nobody's zone.
- [x] 1.10 Routes: `transcode-sessions/seek/post.js` goes, with its place in `server.js`; `transcode-sessions/post.js` without position and generation; `progress/get.js`,
      `sources/files/get.js`, `sources/stats/get.js`, `transcode/session-file/get.js`, `transcode/variant-file/get.js` without `generation`, the last two with the header of the
      request's id; `playback-plan/post.js` without `selectsFile`; `client-logs/post.js`: `seek=<uuid> waitId=<source>:<file>:<seek uuid>` in the pattern of `[first-frame-observation]`.
- [x] 1.11 `server.js`, `bin/cli.js` (`:664-711`): make the stores with `createReader`, `createWriter`; `onViewerGone` ends them. `startProxyServer` takes `isRequestOpen` and hands it to `wireOutputs`;
      `bin/cli.js` gives it as a call of the handler, which is made later (`:664`), as `closeConnection` is one of `webRtcManager.closeSession`. `biome.json` does not change.
- [x] 1.12 Documents: `docs/browser-proxy-contract.md`, `docs/encode-architecture.md`, `docs/first-frame-wait-model.md`, `docs/logs.md`, `docs/playback-start-forecast.md`, `docs/layout.md`,
      `README.md` (wire table), wherever they name the seek route, `generation` or the message `viewer`.
- [x] 1.13 After the rebase onto `58b3e270` (torrent-tv/meta#596), as in Design, "The trace of the first frame": `contract/actual-trace.js` (`seekId` in the context, `identity` and `clock`), `ViewerRequests.traceOwnershipOf`,
      `ViewerRequests.adoptSeek` with `onSeekAdopted` through `wire-outputs.js` and `server.js`, `utils/wait-trace.js` (`identify`, `remember`, `pruneViewers`, the `preHandler` hook), `routes/api/sources/post.js`,
      `routes/api/playback-plan/post.js`; `docs/logs.md` (the rows `identity` and `clock`, the list of the header's fields) and `docs/browser-proxy-contract.md` ("Observation-only actual action correlation").
      `git grep -n generation -- contract/actual-trace.js utils/wait-trace.js` returns nothing. The tests of #596 and #588 as in the table there. AC 3.1, 3.2.

## 2. Report and choices from the viewer's store (changesets: contract `minor`, proxy `minor`)

- [x] 2.1 `contract/asyncapi.json`: `report`, `picture`, `subtitles`, `link.sample`, with the bounds of Design; in `requestDemand` the form `available: true` stands first, or a list above its bound is refused as `schema`; the validators. AC 3.2.
- [x] 2.2 `ViewerStores.js`: `picture`, `report`, `subtitles`, in the order and under the conditions of Design, step 3, each call guarded by itself, with the line `[viewing] fact failed`; the time of arrival of a report.
- [x] 2.3 `services/server/viewer-intents.js` (new): `createViewerIntents` with the signatures and effects of Design, "The effects of a report"; `movedForThePlan` moves here.
- [x] 2.4 `Viewer.js`: `report` without the order of captures, epochs and revisions; `appendEpoch` with its totals stays;
      `bufferCaptureReceivedAt` is null for a report of a first synchronization (Design, "The effects of a report");
      `linkSample(sample, now)` (Design, "The samples of the link"). `services/viewer/report-intake.js` and `Viewers.reportSource` take `receivedAt`. `data-channel-handler.js`: `link.sample` in `INBOUND_TYPES`, the option
      `onLinkSample(viewerId, sample)`, which `bin/cli.js` gives.
- [x] 2.5 `request-demand.js`: no `epoch`; `seek` and `net-report` leave `CONTROL_ROUTES` and `NO_CONTENT_ROUTES`.
- [x] 2.6 `SourcePreparation.subtitleReadyFor`, `Viewers.selectsSubtitle`: a choice is kept as stated and refused by the read table, by the option `subtitleTracksFor` that `server.js` gives (Design, "A subtitle choice that cannot be read"). `#chosenSubtitleOf` stays.
- [x] 2.7 Routes `transcode-sessions/net-report`, `sources/viewer`, POST `subtitles` go, with their places in `server.js`. GET `subtitles` stays until stage 4.
      The fields of the link leave the requests: `transcode-sessions/post.js` and `createOrGetSession` without `viewerLinkMbps`, `linkSample*`, `bufferedAheadSec`, `bufferLimitSeconds` and without the call of `viewer.report`;
      `sources/files/get.js`, `sources/stats/get.js`, `noteWaitFileSnapshot`, `noteWaitSourceSnapshot`, `linkMeasurementOf` without `linkMbps` and `linkSampleAgeMs`. AC 3.2.
- [x] 2.8 The documents of 1.12 for the report, the choices and `link.sample`; in `docs/browser-proxy-contract.md` also the queries of `files` and `stats` (`:14`, `:15`). Open changes that name the old form: `browser-demand-schedule` (its spec, `:94`, `:199`, `:385`), `address-names-picture`
      (its spec: "generation" is "viewing between two seeks"), `adaptive-bitrate`, `browser-fragment-processing`, `one-way-per-task`; `cold-start`, `open-soundtrack-with-session`,
      `subtitle-language`, `track-selection`, `track-start-record`, `transcode-quality` where they describe what is still to be built.
- [x] 2.9 The search of AC 3.1 returns only `ChapterOrchestrator.js`.
- [x] 2.10 This change archived; in the specification `playback-start-forecast`, "Terms", an action is the viewer's adopted seek.

## 3. Outside this repository

The steps of the release are tracked in torrent-tv/meta#574.

## Acceptance criteria

| AC | Check |
|---|---|
| 3.1 | the search of the issue; at `5f226b13` 268 lines here, 92 in the server repository (the issue says 258 and 86; the code has moved) |
| 3.2 | `npm test`: the scenarios marked AC 3.2 of `viewer-intents`, `first-frame-action-trace`, `playback-start-forecast`, `link-messages`, `message-contract`, on the real `ViewerStores`, `ViewerRequests`, `Assignments` and handler with fake channels. The page's half is in the server repository |
| 3.3 | Field: ten seeks in a row, a change of soundtrack, a minute of playback with an add-on restart in it. The log of the proxy: the last `[viewing] seek adopted` has the page's last seek, and has it again after the restart with `from=report`; no request for segment 0 after the change of soundtrack |

## Existing tests that hold the old form (for the test writer)

All in `test/no-torrent/`. Of the left viewing: `viewing-generations`, `stale-request-after-seek`, `seek-frees-the-viewers-requests`, `seek-target-not-superseded`, `segment-hold-supersede`,
`held-request-width`, `session-start-generation`, `progress-superseded-log`, `viewer-assignments`, `address-names-picture`, `same-height-switch`, `segment-waited-for-before-place`, `speculative-hold`.
Of the forecast: `viewer-forecast-state`, `viewer-forecast-phase`, `viewer-forecast-parity`, `viewer-playback-state`, `progress-*`, `playback-readiness-demand`, `readiness-*` (with `readiness-completion-support`), `request-demand*`,
`viewer-requests-*`, `stored-forecast-noise`, `start-timing-log`. Of routes and reports: `client-logs-route`, `source-files-route`, `source-stats-route`, `source-preparation`, `report-replans`, `viewer-report-request-demand`,
`viewer-source-selection`, `viewer-states`, `viewer`, `viewing-advice`, `audio-warm-recorded`, `manager-surface`, `one-authority`, `output-*`, `webrtc-control-connection`, `helpers/output.js`, `support/*`.
Of the message `viewer`: `data-channel-viewer-lifecycle`. Found by a search for the old names; some match only by chance (`chapters`).
