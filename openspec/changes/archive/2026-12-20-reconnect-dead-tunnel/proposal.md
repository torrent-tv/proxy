# Proposal: The proxy replaces a tunnel that no longer answers

Issue: torrent-tv/meta#541 (proxy part). The server part (a route and a page check)
is a separate change in the server repository and merges after the add-on release
that carries this one.

## Why

The tunnel to the server carries signalling, the proxy's state and the server's
can-serve questions. The proxy sends the server `{ type: "ping" }` every 30 s
(`services/transport/tunnel-client.js`, `KEEPALIVE_INTERVAL_MS`) and the server
answers each with `{ type: "rtt-probe" }`. Nothing in the proxy looks at the
answer: a connection that stops answering is never closed. `ws` 8.23.4 detects no
dead peer of its own (its README leaves the heartbeat to the application), and
`close()` on a dead peer waits 30 s (`CLOSE_TIMEOUT`) before the socket is
destroyed. So a tunnel the server no longer holds stays as it is until it breaks
by itself or the planned replacement after 90 minutes. While it does, the server
lists no such proxy, and a viewer arriving then is told there is no proxy.

## What changes

1. The proxy decides by itself that a tunnel connection is dead: a ping that has
   had no `rtt-probe` for longer than the deadline. The deadline is derived from
   what this connection measured: the longest of its handshake and of the
   ping-to-probe times it has shown. No number is chosen.
2. A dead connection is replaced the way the planned renewal replaces one: a new
   connection opens first. The unanswered connection stays open until the server has
   answered on a connection that is not dead: for a proxy with a key, the first
   `rtt-probe` of the replacement (the proxy pings it as soon as its identity proof is
   sent, and the server answers a ping only on a registered connection); for a proxy
   without a key, the replacement being open. It is then terminated at once. Nothing of
   the WebRTC sessions is touched.
3. A viewer can tell the proxy over its data channel that the server does not
   list it (`tunnel-unseen`). The proxy never takes that as a fact: it sends a
   ping now instead of at the next keepalive, and the same deadline decides. The
   hint is answered by no message. It is bounded: no state per viewer and at most
   one hint-started ping per keepalive interval for the whole proxy.
4. Log lines state each verdict, the hint, its outcome and its bound, so the field
   shows whether the recovery worked.

## Out of scope

Relaying the tunnel through a viewer; a Retry button; moving a viewer to another
proxy; the server detecting a dead proxy (the server has no heartbeat either: the
reverse half-open state is not changed here); the server route and the page (the
server change); `ha-addon` and `infra` (no change: the add-on takes the new proxy
release through the existing install commits).
