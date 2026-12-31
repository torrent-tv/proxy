# Proposal: The messages between the proxy's threads are events of the contract

Issue: torrent-tv/meta#574, stage 7, acceptance criteria 2.1, 2.2 and 7 (the proxy's part, first commit). The second commit is the change `torrent-facts-in-store`.

## Why

The main thread and the torrent thread talk in a form of their own: `{ command, id, params }` one way and `{ type, id, ... }` the other (`services/torrent/worker/protocol.js`). Nothing describes a
message and nothing checks one. A field that one side renamed and the other did not is found by whoever waits: a read with a wrong range, or a promise that never settles. The page's own events have
no description either: `public/shared/events.js` of the server is a list of names. The server and its cache worker talk in a third form, `{ id, method, ... }`, that nothing describes.

What the viewer gets: a defect in these messages is one line in the log and one failed request, in place of a picture that waits for an answer that never comes.

## What changes

- `contract/asyncapi.json` gets three channels: `torrentThread` with 31 kinds and the form of the answer to each question, `cacheWorker` with the four messages between the server and its cache worker, and `page` with the 50 events of the page.
- `contract/inside.js`, new: writes and reads an event as an object. `contract/validators-inside.js`, new and generated: its checks. The page does not load them.
- Both threads send and check events. A message that is not one is dropped with one `[contract] dropped` line, and whoever waits for it gets an error.
- `contract/replica.js` exports `createStore` of TinyBase, for the page's own facts.
- Gone, because nobody sends or asks them: `list-files`, `chunk`, `chunk-ack` and `pieces-arrived`, with `STREAM_HIGH_WATER_CHUNKS`.

## Impact

- Code: `contract/`, `scripts/build-contract-validators.mjs`, `services/torrent/worker/`. Nothing changes on the wire between page, server and proxy.
- The server repository reads the channels `page` and `cacheWorker`, `inside.js` and `createStore` from the contract's next version. Its changes are `page-facts-one-holder`, `page-events-have-names` and `cache-worker-envelope`.
