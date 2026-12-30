# Proposal: What a proxy says of itself is in its store for the server (proxy)

Issue: torrent-tv/meta#574, stage 5, acceptance criteria 5.1, 5.2 and 5.3 (the proxy's part). The server is the change `proxy-facts-from-store` in the server repository.

## Why

The proxy sends its state and its mapped address as messages, `proxy-state` and `proxy-endpoint` (`services/transport/tunnel-client.js:767-772, 797-799`). A message sent before the server registers the
connection is lost: a server that checks a key discards what comes before the proof, so the proxy runs `onConnect` twice (l.324-326, 377-379) and sends both again. The server tells a proxy to
move by a message too, `server-moving` (l.353-359).

What the viewer gets: after a reconnect or a release of the server their proxy is chosen by what it says now, with no message whose loss leaves the server without it. It is also the ground the
next two changes stand on: a connection made during a release that ends by itself.

## What changes

- The contract gets the stores `server.sync` (server writes) and `proxy.sync` (proxy writes), with `leaving`, `state` and `endpoint`.
- `services/transport/ServerStores.js`, new, is the one place on the proxy that reads and writes them.
- The messages `proxy-state`, `proxy-endpoint` and `server-moving`, `onConnect`, `resend`, `sendState` and `sendEndpoint` go.

## Impact

- Code: `contract/`, `services/transport/`, `bin/cli.js`. A server of the old form gets no state from this proxy and cannot tell it to move: see `design.md`, "Order of releases".
