# Tasks: The quality advice and the live sessions are facts of the proxy's store (proxy)

Issue torrent-tv/meta#574, stage 4. One commit (changesets: contract `minor`, proxy `minor`); it builds, runs and passes `bash scripts/check.sh all`. It needs none of the other
changes of stage 4. No test starts a torrent: outputs, viewers and channels are fakes. "Design" is `design.md` of this change.

## 1. The facts

- [x] 1.1 `contract/asyncapi.json`: `advice`, `sessions`, as in Design, "The facts"; run `node scripts/build-contract-validators.mjs`. AC 4.1.
- [x] 1.2 `services/viewer/ViewerStores.js`: port `sessionsOf`, functions `advise` and `sessionsChanged`, `sessions` in `answersOf`; the file's header comment names the facts. AC 4.1.
- [x] 1.3 `services/viewer/{Viewer,Viewers}.js`: `addressed`, `addresses`, its end in `outputGone`; `report-intake.js`; `OutputLifecycle.releaseSessionConsumer` takes the released id out. `services/server/ViewerRequests.js`: `claim` uses it, `sessionsOf`; `#viewingAdviceOf` unchanged for the progress answer; `tellViewingAdvice(sessionId, consumerId)` makes the fact (word of the verdict only, absent
      instead of null), calls `host.advise` and logs when it returns true. AC 4.1.
- [x] 1.4 `services/server/wire-outputs.js`, `server.js`: the wiring of Design, "What goes". `server.js` stays composition only (`composition-root-states-no-facts.test.js`). AC 4.1.

## 2. What goes

- [x] 2.1 `services/transport/data-channel-handler.js`, `bin/cli.js`, `services/server/OutputLifecycle.js` (l.98-100 and the host list l.58), `services/viewer/ViewerPlaybackState.js` (`noteAdvice` and `owner.advice`),
      `ViewerRequests.viewerNamed`. AC 4.1.
- [x] 2.2 `git grep -nE "viewing-advice|session-gone|onViewingAdvice|onSessionGone|noteSessionGone|noteAdvice|viewerNamed|publishViewingAdvice|publishSessionGone|sendToViewer" -- . ':!CHANGELOG.md' ':!openspec/changes/archive'`
      finds only this change's own files. AC 4.1.

## 3. Documents

- [x] 3.1 `README.md:114-116`: two kinds with a form of their own are left (`subtitle-cues`, `chapters-changed`).
- [x] 3.2 `docs/browser-proxy-contract.md`: the store table (l.279-300) gains the two facts; the section "Viewing advice and session end" (l.404-413) goes.
- [x] 3.3 `docs/logs.md:550-553` (when the advice line is written) and the new line; `docs/first-frame-wait-model.md:277` (P14.1); `docs/layout.md:196-202`.
- [x] 3.4 This change is archived in the same commit.

## Tests that change

- `test/no-torrent/viewing-advice.test.js`: its cases move to the store; "A route presents the viewer" and "A viewer connects again" go with `viewerNamed`.
- `data-channel-viewer-lifecycle.test.js`: the cases of `session-gone`. `viewer-stores.test.js`: every construction gains `sessionsOf`; new cases below.
- `helpers/contract-bad-facts.js`: bad values of both facts.

## Acceptance

| AC 4.1 | Check |
|---|---|
| Advice changed while the page is away is on the page after reconnecting | `viewer-stores.test.js`: writer and reader over fake channels; two connections, both closed for the page's reader while a third keeps the viewer; the replica then equals the store |
| A session that ended while the page is away | the same: `sessions` with the id, then without it; the replica gets the second value |
| A restarted proxy whose clock is 10 minutes behind | the same with a second `createViewerStores` and `now` 600 000 ms less: the replica has the new store's `advice` and `sessions` and nothing of the old |
| The id is in the store before the start is answered | `viewing-advice.test.js`: a start whose answer is held; at the moment of the answer the store has the id |
| A start answered with a step of another viewer's picture | `viewing-advice.test.js`: the first viewer has a picture and a step; the second one's start is answered with that step; its id is in the second one's `sessions`, stays when they move to another step and back, and leaves when it is disposed |
| A start that ends without an answer after its claim | the same file: the opening throws after the claim, and once the request is aborted there: the id is not in `sessions`; with the id there before the start, it stays |
| An addressed picture is marked a step for another viewer | the same file: `markStep` on it changes no `sessions` |
| A viewer let go of comes back | the report that names the output puts its id into the new store |
| A disposed session | the same file: two viewers on one output; it is disposed; both stores lose the id |
| Two equal judgements | one write, one log line |
| A viewer without a store | `advise` and `sessionsChanged` do nothing and do not throw |

Field check AC 4.2: with the page's changes, in the change `cues-from-stores` of the server repository.
