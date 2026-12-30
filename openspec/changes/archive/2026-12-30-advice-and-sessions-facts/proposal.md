# Proposal: The quality advice and the live sessions are facts of the proxy's store (proxy)

Issue: torrent-tv/meta#574, stage 4, acceptance criteria 4.1 and 4.2. The page is the change `advice-and-sessions-from-store` in the server repository.

## Why

The proxy sends the quality advice and the end of a session once, as messages of their own form, to one channel
(`services/transport/data-channel-handler.js`, `sendToViewer`). A page whose channel is closed at that moment never gets them. The advice is
repeated only when the viewer is named on a connection (`ViewerRequests.viewerNamed`); a session's end is not repeated at all, and the page
learns it from a request that fails.

What the viewer gets: after a short loss of the control connection the picture goes to the quality the proxy last asked for, and a
session that ended meanwhile is rebuilt at once.

## What changes

1. `viewing.sync` gains `advice` (what `viewing-advice` said, for the session it names) and `sessions` (the sessions the viewer is on).
2. `ViewerStores` writes both. The library brings them to every connection of the viewer, now and after a loss.
3. The messages `viewing-advice` and `session-gone` go, with `sendToViewer`, `viewerNamed`, the argument `again`, and the memory of the advice last sent.

A page of the contract 0.5.0 refuses a `viewing.sync` with a fact it does not know and closes its connections. The page that reads the facts is
therefore served before a proxy with this change is installed (design, "Order of releases").

## Impact

`contract/` (`minor`), `services/viewer/{ViewerStores,ViewerPlaybackState}.js`, `services/server/{ViewerRequests,wire-outputs,OutputLifecycle}.js`,
`services/transport/data-channel-handler.js`, `server.js`, `bin/cli.js`, `README.md`, `docs/{browser-proxy-contract,logs,layout,first-frame-wait-model}.md`.
No new dependency, route or timer.
