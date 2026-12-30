# Proposal: The subtitle lines of a track are a store (proxy)

Issue: torrent-tv/meta#574, stage 4, AC 4.1 and 4.2. The page is the change `cues-from-stores` in the server repository.

## Why

The proxy sends new lines of an embedded track once, with a number of its own (`seq`) after which the page asks for the rest over HTTP. The walk over the file and the packet read of a seek each number the same lines anew
(`SubtitleCues.js:237`, `SubtitleOrchestrator.js:83-122`); when the second has begun, what the first finds is not sent (`SubtitleWalk.js:153`). After a proxy restart the page's number is from another count. Who wants the
lines is remembered from the path of the request (`Viewers.wantsCues`).

What the viewer gets: with subtitles on, every line the proxy has read, once, also after a lost connection or a restart, without a request.

## What changes

1. Each text track of a file has one `material.sync` store. Both reads hand their lines to one owner, which merges them and gives each line one key for the life of the store.
2. A file is walked because a present viewer has it selected, not because somebody has asked over HTTP. As today, this does not depend on the chosen track.
3. A track above a bound keeps the lines found first and says so in `track.cut`.
4. The message `subtitle-cues`, the embedded part of `GET /api/subtitles`, its cursor and the subscription go. A subtitle file is still served by that route.

It needs `chapters-store`. It is installed after the page that reads the stores is served (`advice-and-sessions-facts`, design, "Order of releases").

## Impact

`contract/asyncapi.json` (`minor`), new `services/media/TrackCues.js`, `services/viewer/{MaterialStores,Viewers,Viewer}.js`, `services/media/{SubtitleCues,SubtitleOrchestrator,SubtitleWalk}.js`, `services/server/viewer-intents.js`,
`services/server/controllers/SubtitleController.js`, `routes/api/subtitles/get.js`, `services/transport/data-channel-handler.js`, `server.js`, `bin/cli.js`, the documents. No new dependency or timer.
