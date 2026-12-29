# Proposal: The viewer's intents as facts of one store (proxy)

Issue: torrent-tv/meta#574, stage 3 "The viewer's intents". Design:
`meta/research/event-system-design-2026-12-24-ttv574.md`. The page is the change of the same name in the server repository.

## Why

A seek, the position report and the choices of a viewer reach the proxy as separate HTTP requests. Their order is worked out
from numbers of ours: `generation`, `waitEpoch`, `seekEpoch`, `captureRevision`, `linkSampleRevision` (268 lines in `services`,
`routes`, `bin`, `server.js` at `43f04f07`). Each is a second copy of "which seek is the present one", and a restarted proxy has none
of them. A seek made while the connection is down is lost, or refused when its number is behind.

## What changes

1. The page is the only writer of `viewer.sync`: file, seek, pause, picture, subtitle choice, report. The proxy keeps a replica of it for each viewer
   and answers in its own store, `viewing.sync`.
2. The proxy adopts the last seek on the viewer, with an output or without one, places them by seek and report together, and answers
   with the seek's id. Ids are random and compared for equality only.
3. A cancelled request takes its entry in `Assignments` with it, and a held request ends by its cancellation. A seek wakes none.
4. The routes `transcode-sessions/:id/seek`, `transcode-sessions/:id/net-report`, `sources/viewer`, POST `subtitles` and the message `viewer` go. A session start
   carries no position. Link samples become the event `link.sample`.
5. The counters above go. The contract gains the facts it lacked.

The new proxy does not work with a page of the old form, nor the new page with an old proxy (`design.md`, "Order of release").

## Impact

`contract/` (two `minor` versions), `services/viewer/` (new `ViewerStores.js`), `services/server/`, `services/encode/Renditions.js`,
`services/torrent/PlaybackResolution.js`, `services/transport/data-channel-handler.js`, `routes/`, `server.js`, `bin/cli.js`, `docs/`, `README.md`.
No new dependency.
