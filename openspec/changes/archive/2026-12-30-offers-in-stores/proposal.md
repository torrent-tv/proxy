# Proposal: Offers and answers of a connection are in the stores (proxy)

Issue: torrent-tv/meta#574, stage 5, acceptance criteria 5.1, 5.3 and 5.4 (the proxy's part). The server and the page are the change `signalling-in-stores` in the server repository.

## Why

An offer, an answer and each candidate is a message `signal` (`services/transport/tunnel-client.js:389-416, 782-787`; `services/transport/webrtc-manager.js:320-378, 449-501`). Each exists only on the
socket it was sent on. When the server is released while a page connects, what was under way is lost, and the page waits until its 30 s are over.

What the viewer gets: a page that is connecting while the server is released goes on and connects, without a touch.

## What changes

- `offers` in `server.sync` and `answers` in `proxy.sync`; the page's and the server's stores `connecting.sync` and `signalling.sync` are described in the contract too.
- A peer connection is known by the id of its offer. The offer says its `role`, `media` or `control`. `session`, `connectionId` and `separateControl` go.
- An offer that comes again is answered from the peer that it has.

## Impact

- Code: `contract/`, `services/transport/{ServerStores,webrtc-manager,tunnel-client,data-channel-handler}.js`, `bin/cli.js`. Outside this repository: `meta/stand/wedge/driver.mjs`.
- A page of the old form cannot connect through this proxy: `server-stores-own-facts/design.md`, "Order of releases".
