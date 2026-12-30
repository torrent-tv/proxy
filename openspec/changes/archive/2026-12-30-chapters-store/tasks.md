# Tasks: A file's chapters are a store (proxy)

Issue torrent-tv/meta#574, stage 4. One commit (changesets: contract `minor`, proxy `minor`), after `framed-store-events`; it builds, runs and passes `bash scripts/check.sh all`. No test starts a torrent: the container, the
subscription and the channels are fakes. "Design" is `design.md` of this change.

- [x] 1.1 `contract/asyncapi.json`: `state`, `chapters`, `section`; `node scripts/build-contract-validators.mjs`. AC 4.1.
- [x] 1.2 `services/viewer/MaterialStores.js`, as in Design. AC 4.1.
- [x] 1.3 `services/viewer/ViewerStores.js`: port `material`, `materialChanged`, the five points of Design. AC 4.1.
- [x] 1.4 `services/media/ChapterOrchestrator.js`: `read`, `releaseUnwanted(isWanted)`, `forget`; `onChanged({ sourceKey, fileIndex, result })`. AC 4.1.
- [x] 1.5 `services/server/viewer-intents.js`: port `readsChapters`. `server.js`: the wiring; `onSourceForgotten` calls `forget` of `MaterialStores` after that of the readers. AC 4.1.
- [x] 1.6 `services/transport/data-channel-handler.js`: `material.sync` in `INBOUND_TYPES`, given to `onStoreEvent` like the other two. AC 4.1.
- [x] 1.7 What goes, as in Design. `git grep -nE "chapters-changed|chapterChannels|publishChaptersChanged|onChaptersChanged|ChapterController" -- . ':!CHANGELOG.md' ':!openspec/changes/archive'` finds only this change. AC 4.1.
- [x] 2.1 `docs/browser-proxy-contract.md`: "File chapters" (l.77-150) describes the store; the store table (l.279-300) gains `material` and the stores; `README.md:113-116`; `docs/layout.md:197-202`; `docs/logs.md`. AC 4.1.
- [x] 2.2 This change is archived in the same commit.

## Tests that change

- `chapters.test.js`: the reading of containers stays; the cases of `get`, `generation`, `revision`, expiry and of the route are written for `read` and the store.
- `data-channel-viewer-lifecycle.test.js`: the cases of `chapters-changed`. `viewer-stores.test.js`: constructions gain `material`; new cases. New: `material-stores.test.js`. `helpers/contract-bad-facts.js`.
- `composition-root-states-no-facts.test.js` holds as it is.

## Acceptance

| AC 4.1 | Check |
|---|---|
| A chapter changed while the page is away | `material-stores.test.js`: reader and writer over fake channels; detached, a second result written, attached again: the replica equals the store |
| A restarted proxy whose clock is 10 minutes behind | two `createMaterialStores`, the second with `now` 600 000 ms less: another id; its replica has only its own records |
| Old names, none, new names | `viewer-stores.test.js`: the source is forgotten and read again with the viewer present: `material` has the id, then `{ tracks: {} }`, then another id |
| Another file is opened while events wait | `material-stores.test.js`: `detach` calls `forget` of the connection with each store's id |
| The store is attached before it is named | order of the calls on a recording connection: a question asked on the message with `material` is answered |
| `material` stands before `seekAnswer` | `viewer-stores.test.js` |
| A shorter list | the records at its end are withdrawn |
| Two viewers of one file, one leaves | the other's store goes on; the container was read once |
| Nobody plays, nobody is left | no read before a report with `playing`; an incomplete reading is withdrawn when the last viewer leaves |
| No `generation` | `git grep -niE "generation|waitEpoch|seekEpoch|captureRevision|linkSampleRevision" -- services routes bin server.js` finds, comments apart, only lines of the opening trace (torrent-tv/meta#597): `pool-adapter.js:178`, `data-channel-handler.js` (`forwardRequest` and l.66), `opening-map-observation.js:38-39` |
