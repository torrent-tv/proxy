# Proposal: one limit for a request's body

Issue: torrent-tv/meta#588.

## Why

A request that reaches the proxy over a data channel may carry a body of at most 32 MiB
(`services/transport/loopback-forward.js`, `MAX_REQUEST_BODY_BYTES`). The HTTP server itself takes 256 MiB (`server.js`,
`bodyLimit`), with the reason that it is reachable from this machine only. It is not: `--host 0.0.0.0` is a documented way to
start it. The same torrent file is refused on one way in and read whole on the other, and what the proxy keeps for a torrent
grows with the size of its file.

## What changes

The HTTP server takes a body of at most `MAX_REQUEST_BODY_BYTES`, the one number that both ways in use.
