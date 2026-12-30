# Proposal: A file's chapters are a store (proxy)

Issue: torrent-tv/meta#574, stage 4, AC 4.1 and 4.2. The page is the change `chapters-from-store` in the server repository.

## Why

The page asks for chapters over HTTP, the proxy remembers the channel that asked (`chapterChannels`, by the path of the request) and sends it `chapters-changed`, after which the page asks again. A page whose
channel is replaced in between is told nothing until it asks. The answers are ordered by a `generation` and a `revision` of our own.

What the viewer gets: the chapters appear as soon as their bytes are here, also when the connection was lost meanwhile.

## What changes

1. Each file has one `material.sync` store for its chapters, written for all viewers of the file by the new `services/viewer/MaterialStores.js`.
2. `viewing.sync` gains the first `material`: the ids of the stores of the viewer's file.
3. `ChapterOrchestrator` writes there. `generation`, `revision`, the hour after which an answer expired, `GET /api/sources/:sourceKey/chapters`, `chapters-changed` and `chapterChannels` go.

It needs `framed-store-events`. It is installed after the page that reads the store is served (`advice-and-sessions-facts`, design, "Order of releases").

## Impact

`contract/asyncapi.json` (`minor`), `services/viewer/{MaterialStores,ViewerStores}.js`, `services/media/ChapterOrchestrator.js`, `services/server/viewer-intents.js`, `services/transport/data-channel-handler.js`, `server.js`, `bin/cli.js`,
`routes/api/sources/chapters/` and `services/server/controllers/ChapterController.js` (removed), the documents. No new dependency or timer.
